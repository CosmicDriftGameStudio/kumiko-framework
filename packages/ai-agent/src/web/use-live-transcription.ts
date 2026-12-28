import { TRANSCRIBE_STREAM_SAMPLE_RATE } from "@cosmicdrift/kumiko-ai-foundation/web";
import { useCallback, useEffect, useRef, useState } from "react";
import * as z from "zod";
import {
  LIVE_TRANSCRIBE_END_REASONS,
  LIVE_TRANSCRIBE_WS_PATH,
  type LiveTranscribeEndReason,
  TRANSCRIBE_LANGUAGE_PATTERN,
  TRANSCRIPTION_QUOTA_EXHAUSTED_REASON,
} from "../constants.ts";
import { PCM_CAPTURE_PROCESSOR_NAME, PCM_CAPTURE_WORKLET_SOURCE } from "./pcm-capture-worklet.ts";
import type { VoiceRecorderState } from "./use-voice-recorder.ts";

export type LiveEndReason = LiveTranscribeEndReason;

export type LiveTranscriptionState = VoiceRecorderState & {
  /** Full text so far, replaced with every update; empty when idle. */
  readonly partialText: string;
  /** Set when the server ended the dictation on its own; the text so far was still delivered. */
  readonly endedBy: LiveEndReason | null;
};

const serverEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("partial"), text: z.string() }),
  z.object({
    type: z.literal("final"),
    text: z.string(),
    reason: z.enum(LIVE_TRANSCRIBE_END_REASONS).optional(),
  }),
  z.object({ type: z.literal("error"), reason: z.string().optional() }),
]);

type Session = {
  readonly socket: WebSocket;
  readonly context: AudioContext;
  readonly node: AudioWorkletNode;
  readonly stream: MediaStream;
  ready: boolean;
  stopping: boolean;
  done: boolean;
  partialText: string;
};

function isLiveCaptureSupported(): boolean {
  return (
    typeof globalThis.WebSocket !== "undefined" &&
    typeof globalThis.AudioContext !== "undefined" &&
    typeof globalThis.AudioWorkletNode !== "undefined" &&
    typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function"
  );
}

function liveSocketUrl(language: string | undefined): string {
  const { protocol, host } = window.location;
  const scheme = protocol === "https:" ? "wss:" : "ws:";
  // Transcription models want the bare language ("de"), not a region-tagged UI locale ("de-DE").
  const primaryLanguage = language?.split("-")[0];
  const query =
    primaryLanguage !== undefined && TRANSCRIBE_LANGUAGE_PATTERN.test(primaryLanguage)
      ? `?language=${encodeURIComponent(primaryLanguage)}`
      : "";
  return `${scheme}//${host}${LIVE_TRANSCRIBE_WS_PATH}${query}`;
}

function releaseAudio(session: Session): void {
  session.node.port.onmessage = null;
  session.node.disconnect();
  for (const track of session.stream.getTracks()) track.stop();
  void session.context.close().catch(() => undefined);
}

/**
 * Live dictation over a WebSocket that is only open while a dictation runs. Same contract as
 * `useVoiceRecorder`: the transcript goes to `onTranscript`, a turn is never sent from here.
 */
export function useLiveTranscription(
  onTranscript: (text: string, options?: { readonly interrupted: boolean }) => void,
  language?: string,
): LiveTranscriptionState {
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [partialText, setPartialText] = useState("");
  const [endedBy, setEndedBy] = useState<LiveEndReason | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const openingRef = useRef(false);
  // Set when stop/cancel arrives before the session is ready (key released while the mic or socket opens).
  const endRequestedRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const languageRef = useRef(language);
  languageRef.current = language;

  const resetUi = useCallback(() => {
    setRecording(false);
    setPending(false);
    setStream(null);
    setPartialText("");
  }, []);

  const end = useCallback(
    (session: Session, outcome: "delivered" | "cancelled" | "failed" | "quota") => {
      // skip: already ended (final and socket close race)
      if (session.done) return;
      session.done = true;
      if (sessionRef.current === session) sessionRef.current = null;
      releaseAudio(session);
      session.socket.close();
      resetUi();
      if (outcome === "failed") setFailed(true);
      // Only the user's cancel drops words already recognised; a broken connection or spent quota keeps them.
      if ((outcome === "failed" || outcome === "quota") && session.partialText.trim() !== "") {
        onTranscriptRef.current(session.partialText, { interrupted: true });
      }
    },
    [resetUi],
  );

  const begin = useCallback(async () => {
    // skip: already opening or running
    if (openingRef.current || sessionRef.current) return;
    openingRef.current = true;
    endRequestedRef.current = false;
    setFailed(false);
    setQuotaExhausted(false);
    setEndedBy(null);
    setPartialText("");
    let media: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (endRequestedRef.current) {
        // skip: stopped while the microphone was opening
        for (const track of media.getTracks()) track.stop();
        openingRef.current = false;
        // skip: stopped while the microphone was opening
        return;
      }
      // Native rate on purpose: Firefox rejects a MediaStreamSource whose rate differs from the context's.
      context = new AudioContext();
      const moduleUrl = URL.createObjectURL(
        new Blob([PCM_CAPTURE_WORKLET_SOURCE], { type: "text/javascript" }),
      );
      try {
        await context.audioWorklet.addModule(moduleUrl);
      } finally {
        URL.revokeObjectURL(moduleUrl);
      }
      const node = new AudioWorkletNode(context, PCM_CAPTURE_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        processorOptions: { targetRate: TRANSCRIBE_STREAM_SAMPLE_RATE },
      });
      context.createMediaStreamSource(media).connect(node);
      await context.resume();
      if (endRequestedRef.current) {
        for (const track of media.getTracks()) track.stop();
        void context.close().catch(() => undefined);
        openingRef.current = false;
        // skip: stopped or unmounted while the audio graph was being set up
        return;
      }
      const socket = new WebSocket(liveSocketUrl(languageRef.current));
      const session: Session = {
        socket,
        context,
        node,
        stream: media,
        ready: false,
        stopping: false,
        done: false,
        partialText: "",
      };
      sessionRef.current = session;
      openingRef.current = false;

      node.port.onmessage = (message: MessageEvent<ArrayBuffer | null>) => {
        if (message.data === null) {
          // The worklet flushed its last partial chunk: only now is stopping safe.
          if (session.stopping && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "stop" }));
          }
        } else if (session.ready && socket.readyState === WebSocket.OPEN) {
          // Also while stopping: the flush delivers the last, partial chunk after `stopping` is set.
          socket.send(message.data);
        }
      };
      socket.onmessage = (message) => {
        let parsed: ReturnType<typeof serverEventSchema.safeParse>;
        try {
          parsed = serverEventSchema.safeParse(JSON.parse(String(message.data)));
        } catch {
          end(session, "failed");
          // skip: malformed server frame ends the dictation
          return;
        }
        if (!parsed.success) {
          end(session, "failed");
          // skip: unknown server frame ends the dictation
          return;
        }
        const event = parsed.data;
        if (event.type === "ready") {
          if (endRequestedRef.current) {
            // skip: released before the socket was ready, nothing was said
            end(session, "cancelled");
            // skip: released before the socket was ready, nothing was said
            return;
          }
          session.ready = true;
          setStream(media ?? null);
          setRecording(true);
        } else if (event.type === "partial") {
          session.partialText = event.text;
          setPartialText(event.text);
        } else if (event.type === "final") {
          if (event.reason !== undefined) setEndedBy(event.reason);
          end(session, "delivered");
          onTranscriptRef.current(event.text);
        } else if (event.reason === TRANSCRIPTION_QUOTA_EXHAUSTED_REASON) {
          // "quota", not "failed": the recorder fallback would hit the same used-up budget.
          setQuotaExhausted(true);
          end(session, "quota");
        } else {
          end(session, "failed");
        }
      };
      socket.onclose = () => end(session, "failed");
    } catch {
      openingRef.current = false;
      if (media) for (const track of media.getTracks()) track.stop();
      if (context) void context.close().catch(() => undefined);
      resetUi();
      setFailed(true);
    }
  }, [end, resetUi]);

  const start = useCallback(() => void begin(), [begin]);

  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session) {
      if (openingRef.current) endRequestedRef.current = true;
      // skip: mic still opening: the end request is honored when it opened
      return;
    }
    // skip: already stopping, or not ready (handled when ready arrives)
    if (session.stopping) return;
    if (!session.ready) {
      endRequestedRef.current = true;
      // skip: not ready yet: the end request is honored when ready arrives
      return;
    }
    session.stopping = true;
    setRecording(false);
    setPending(true);
    setStream(null);
    // Mic released right away; the worklet answers the flush and then the stop message is sent.
    for (const track of session.stream.getTracks()) track.stop();
    session.node.port.postMessage("flush");
  }, []);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    if (session) end(session, "cancelled");
    else if (openingRef.current) endRequestedRef.current = true;
  }, [end]);

  // biome-ignore lint/plugin: releases mic, AudioContext and socket when the panel unmounts mid-dictation
  useEffect(() => cancel, [cancel]);

  const toggle = useCallback(() => {
    if (sessionRef.current) stop();
    else start();
  }, [start, stop]);

  return {
    supported: isLiveCaptureSupported(),
    recording,
    pending,
    failed,
    quotaExhausted,
    stream,
    partialText,
    endedBy,
    start,
    stop,
    cancel,
    toggle,
  };
}
