import { useMutation } from "@cosmicdrift/kumiko-renderer";
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_SPEAK_TEXT_CHARS, SPEAK_QN } from "../constants.ts";
import { speechTextOf, splitSpeechChunks } from "../lib/speech-text.ts";

type PlaybackOutcome = "finished" | "failed" | "cancelled";

/** Reported once per playback that ran to its end or failed; a stop reports nothing. */
export type PlaybackEndHandler = (outcome: "finished" | "failed") => void;

type SpeakResult = { readonly audio: string; readonly mimeType: string };

export type SpeechPlayback = {
  /** The turn currently being fetched or played; null when idle. */
  readonly activeTurnId: string | null;
  readonly failed: boolean;
  /** Starts reading `markdown` for `turnId`, or stops when that turn is already active. */
  readonly toggle: (turnId: string, markdown: string) => void;
  readonly stop: () => void;
};

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

function revokeWhenReady(pending: Promise<string | null> | null): void {
  void pending?.then((url) => {
    if (url !== null) URL.revokeObjectURL(url);
  });
}

/**
 * One read-aloud playback at a time: an answer is cut into chunks, each fetched
 * via `ai-agent:write:speak` and played through a single audio element while the
 * next chunk loads. Starting or stopping bumps a generation so a chunk that is
 * still in flight never starts playing afterwards.
 */
export function useSpeechPlayback(
  drawerOpen: boolean,
  onPlaybackEnd?: PlaybackEndHandler,
): SpeechPlayback {
  const speak = useMutation<SpeakResult>(SPEAK_QN);
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const onPlaybackEndRef = useRef(onPlaybackEnd);
  onPlaybackEndRef.current = onPlaybackEnd;

  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const generationRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const settlePlaybackRef = useRef<((completed: boolean) => void) | null>(null);

  const stop = useCallback(() => {
    generationRef.current += 1;
    audioRef.current?.pause();
    settlePlaybackRef.current?.(false);
    setActiveTurnId(null);
  }, []);

  const fetchChunk = useCallback(async (text: string): Promise<string | null> => {
    try {
      const result = await speakRef.current.mutate({ text });
      if (!result.isSuccess || !result.data) return null;
      return base64ToBlobUrl(result.data.audio, result.data.mimeType);
    } catch {
      return null;
    }
  }, []);

  const playUrl = useCallback((url: string): Promise<boolean> => {
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    return new Promise<boolean>((resolve) => {
      const settle = (completed: boolean) => {
        settlePlaybackRef.current = null;
        audio.onended = null;
        audio.onerror = null;
        resolve(completed);
      };
      settlePlaybackRef.current = settle;
      audio.onended = () => settle(true);
      audio.onerror = () => settle(false);
      audio.src = url;
      audio.play().catch(() => settle(false));
    });
  }, []);

  const playChunks = useCallback(
    async (chunks: readonly string[], isCurrent: () => boolean): Promise<PlaybackOutcome> => {
      const startFetch = (index: number): Promise<string | null> | null => {
        const chunk = chunks[index];
        return chunk === undefined ? null : fetchChunk(chunk);
      };
      let upcoming = startFetch(0);
      try {
        for (let index = 0; upcoming !== null; index++) {
          const url = await upcoming;
          upcoming = startFetch(index + 1);
          if (url === null) return "failed";
          if (!isCurrent()) {
            URL.revokeObjectURL(url);
            return "cancelled";
          }
          const completed = await playUrl(url);
          URL.revokeObjectURL(url);
          if (!isCurrent()) return "cancelled";
          if (!completed) return "failed";
        }
        return "finished";
      } finally {
        revokeWhenReady(upcoming);
      }
    },
    [fetchChunk, playUrl],
  );

  const toggle = useCallback(
    (turnId: string, markdown: string) => {
      const stopping = activeTurnId === turnId;
      stop();
      const chunks = stopping
        ? []
        : splitSpeechChunks(speechTextOf(markdown), MAX_SPEAK_TEXT_CHARS);
      if (chunks.length > 0) {
        const generation = generationRef.current;
        const isCurrent = () => generationRef.current === generation;
        setFailed(false);
        setActiveTurnId(turnId);
        void playChunks(chunks, isCurrent).then((outcome) => {
          if (isCurrent()) {
            if (outcome === "failed") setFailed(true);
            setActiveTurnId(null);
            if (outcome !== "cancelled") onPlaybackEndRef.current?.(outcome);
          }
        });
      } else if (!stopping) {
        onPlaybackEndRef.current?.("finished");
      }
    },
    [activeTurnId, playChunks, stop],
  );

  // Closing the drawer must silence the answer, not keep it running unseen.
  // biome-ignore lint/plugin: silences playback when the drawer closes, the audio element lives outside React
  useEffect(() => {
    if (!drawerOpen) stop();
  }, [drawerOpen, stop]);
  // biome-ignore lint/plugin: stops playback on unmount, the audio element lives outside React
  useEffect(() => stop, [stop]);

  return { activeTurnId, failed, toggle, stop };
}
