import { useMutation } from "@cosmicdrift/kumiko-renderer";
import { useCallback, useEffect, useRef, useState } from "react";
import { TRANSCRIBE_QN } from "../constants.ts";
import { isTranscriptionBudgetExceeded } from "../lib/transcription-quota.ts";

// Speech at 24 kbps is plenty and keeps a MAX_RECORDING_MS clip well under the
// framework's 1 MiB request-body limit once base64 inflates it by 4/3.
const AUDIO_BITS_PER_SECOND = 24_000;
const MAX_RECORDING_MS = 120_000;

export type VoiceRecorderState = {
  readonly supported: boolean;
  readonly recording: boolean;
  readonly pending: boolean;
  readonly failed: boolean;
  /** The month's transcription seconds are used up; retrying cannot help until the next period. */
  readonly quotaExhausted: boolean;
  readonly stream: MediaStream | null;
  readonly start: () => void;
  /** Ends the take and transcribes it. Also valid while the mic is still opening. */
  readonly stop: () => void;
  /** Ends the take and drops the audio without transcribing. */
  readonly cancel: () => void;
  readonly toggle: () => void;
};

function isVoiceCaptureSupported(): boolean {
  return (
    typeof globalThis.MediaRecorder !== "undefined" &&
    typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function"
  );
}

// Chunked so String.fromCharCode never exceeds the engine's argument limit.
const BASE64_CHUNK_BYTES = 0x8000;

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < buffer.length; offset += BASE64_CHUNK_BYTES) {
    chunks.push(String.fromCharCode(...buffer.subarray(offset, offset + BASE64_CHUNK_BYTES)));
  }
  return btoa(chunks.join(""));
}

/**
 * Push-to-talk capture. Hands the transcript to `onTranscript` — never sends a turn.
 * `keepTakeOnUnmount` is read at unmount: true ends the take and still transcribes it (a remount that
 * keeps the draft alive), false drops the audio (the surface is really gone).
 */
export function useVoiceRecorder(
  onTranscript: (text: string) => void,
  keepTakeOnUnmount: () => boolean = () => false,
): VoiceRecorderState {
  const transcribe = useMutation<{ text: string }>(TRANSCRIBE_QN);
  const [recording, setRecording] = useState(false);
  const [failed, setFailed] = useState(false);
  const [quotaExhausted, setQuotaExhausted] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const openingRef = useRef(false);
  // Set when stop/cancel arrives while getUserMedia is still pending (key released before the mic opened).
  const endRequestedRef = useRef(false);
  // Takes are numbered so a cancel also reaches one whose transcription is already under way.
  const takeCountRef = useRef(0);
  const droppedThroughRef = useRef(0);
  const dropTakes = useCallback(() => {
    droppedThroughRef.current = takeCountRef.current;
  }, []);

  const begin = useCallback(async () => {
    // skip: already opening or recording
    if (openingRef.current || recorderRef.current) return;
    openingRef.current = true;
    endRequestedRef.current = false;
    const take = ++takeCountRef.current;
    const dropped = () => take <= droppedThroughRef.current;
    setFailed(false);
    setQuotaExhausted(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      openingRef.current = false;
      if (endRequestedRef.current) {
        for (const track of stream.getTracks()) track.stop();
        // skip: stopped while the microphone was opening
        return;
      }
      const recorder = new MediaRecorder(stream, {
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        recorderRef.current = null;
        setStream(null);
        setRecording(false);
        // skip: recording was cancelled, nothing to deliver
        if (dropped()) return;
        const blob = new Blob(chunks, { type: recorder.mimeType });
        void (async () => {
          try {
            const result = await transcribe.mutate({
              audio: await blobToBase64(blob),
              mimeType: recorder.mimeType,
            });
            if (dropped()) return;
            if (result.isSuccess && result.data) {
              onTranscript(result.data.text);
            } else if (isTranscriptionBudgetExceeded(result)) {
              setQuotaExhausted(true);
            } else {
              setFailed(true);
            }
          } catch {
            if (!dropped()) setFailed(true);
          }
        })();
      };
      recorderRef.current = recorder;
      recorder.start();
      setStream(stream);
      setRecording(true);
      // Hard stop so a forgotten recording can't grow past the body limit.
      // Identity check: a stale timer from an earlier take must not cut a
      // later recording short.
      setTimeout(() => {
        if (recorderRef.current === recorder) recorder.stop();
      }, MAX_RECORDING_MS);
    } catch {
      openingRef.current = false;
      setFailed(true);
      setRecording(false);
    }
  }, [transcribe, onTranscript]);

  const start = useCallback(() => void begin(), [begin]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder) recorder.stop();
    else if (openingRef.current) endRequestedRef.current = true;
  }, []);

  const cancel = useCallback(() => {
    dropTakes();
    const recorder = recorderRef.current;
    if (recorder) recorder.stop();
    else if (openingRef.current) endRequestedRef.current = true;
  }, [dropTakes]);

  // Unmount always releases the mic. Audio is dropped only when the surface is really gone; a
  // remount (minimize, dock/float, pop-out) transcribes into the surviving draft instead of
  // silently losing the take. A take still opening is ended once granted.
  const keepTakeOnUnmountRef = useRef(keepTakeOnUnmount);
  keepTakeOnUnmountRef.current = keepTakeOnUnmount;
  // biome-ignore lint/plugin: unmount releases the microphone held by the MediaRecorder, no framework equivalent
  useEffect(
    () => () => {
      if (!keepTakeOnUnmountRef.current()) dropTakes();
      if (openingRef.current) endRequestedRef.current = true;
      recorderRef.current?.stop();
    },
    [dropTakes],
  );

  const toggle = useCallback(() => {
    if (recorderRef.current) stop();
    else start();
  }, [start, stop]);

  return {
    supported: isVoiceCaptureSupported(),
    recording,
    pending: transcribe.pending,
    failed,
    quotaExhausted,
    stream,
    start,
    stop,
    cancel,
    toggle,
  };
}
