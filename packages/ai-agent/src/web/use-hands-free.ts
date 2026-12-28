import { useCallback, useEffect, useRef, useState } from "react";
import {
  advanceSilence,
  type HandsFreeEvent,
  type HandsFreeState,
  INITIAL_SILENCE_STATE,
  nextHandsFreeState,
} from "../lib/hands-free.ts";
import type { HandsFreeAnswer } from "../lib/last-assistant-answer.ts";
import { listenOnWindows, windowsOf } from "./owner-windows.ts";
import type { PlaybackEndHandler } from "./use-speech-playback.ts";
import type { VoiceRecorderState } from "./use-voice-recorder.ts";

export type HandsFreeOptions = {
  /** The mode may run: opted in, both providers available, panel visible. */
  readonly available: boolean;
  /** An element inside the panel; its window (main or Picture-in-Picture) receives the Escape listener too. */
  readonly owner: Element | null;
  readonly recorder: Pick<
    VoiceRecorderState,
    "start" | "stop" | "cancel" | "recording" | "pending" | "failed" | "quotaExhausted"
  >;
  readonly streaming: boolean;
  readonly streamFailed: boolean;
  /** The last stream finished normally; covers a stream that starts and ends between two renders. */
  readonly streamDone: boolean;
  readonly turnCount: number;
  /** Rejects when the send itself fails; a stream error instead shows up as `streamFailed`. */
  readonly sendText: (text: string) => Promise<void>;
  readonly lastAnswer: () => HandsFreeAnswer | null;
  readonly speech: {
    readonly toggle: (turnId: string, markdown: string) => void;
    readonly stop: () => void;
  };
};

export type HandsFree = {
  readonly state: HandsFreeState;
  readonly toggle: () => void;
  /** Feed every audio-level frame; ends the utterance after the pause. */
  readonly feedLevel: (level: number) => void;
  /** Returns true when the transcript was consumed (sent) instead of being left for the input. */
  readonly onTranscript: (text: string) => boolean;
  readonly onPlaybackEnd: PlaybackEndHandler;
};

/**
 * Idle window: the client stream handler (`useStreamHandler`) exposes no idle or timeout signal, so a turn
 * that never answers would hold "waiting" forever. Any progress (new turn, streaming change) restarts it.
 */
export const HANDS_FREE_ANSWER_TIMEOUT_MS = 120_000;

/** Listen → transcribe → send → wait → read the answer aloud → listen again, until stopped. */
export function useHandsFree(options: HandsFreeOptions): HandsFree {
  const { available, owner, streaming, streamFailed, streamDone, turnCount } = options;
  const { recording, pending } = options.recorder;
  // A used-up budget stops the loop like a failure: reopening the mic would only hit it again.
  const failed = options.recorder.failed || options.recorder.quotaExhausted;
  const [state, setState] = useState<HandsFreeState>("idle");
  const stateRef = useRef<HandsFreeState>("idle");
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const silenceRef = useRef(INITIAL_SILENCE_STATE);
  const streamSeenRef = useRef(false);
  const turnCountAtSendRef = useRef(0);
  const answerIdAtSendRef = useRef<string | null>(null);

  const fire = useCallback((event: HandsFreeEvent) => {
    const next = nextHandsFreeState(stateRef.current, event);
    stateRef.current = next;
    setState(next);
  }, []);

  const toggle = useCallback(() => {
    const leaving = stateRef.current === "idle" || stateRef.current === "failed";
    fire(leaving ? "start" : "stop");
    // Only a new take clears the recorder's failure flags, and the listening effect waits for them to be clear.
    if (leaving && !optionsRef.current.recorder.pending) optionsRef.current.recorder.start();
  }, [fire]);

  const feedLevel = useCallback(
    (level: number) => {
      // skip: level frames only matter while listening
      if (stateRef.current !== "listening") return;
      const step = advanceSilence(silenceRef.current, level, Date.now());
      silenceRef.current = step.state;
      if (step.stop) {
        fire("speechEnded");
        optionsRef.current.recorder.stop();
      }
    },
    [fire],
  );

  const onTranscript = useCallback(
    (text: string): boolean => {
      if (stateRef.current !== "listening" && stateRef.current !== "transcribing") return false;
      if (text.trim().length === 0) {
        fire("transcribedEmpty");
      } else {
        streamSeenRef.current = false;
        turnCountAtSendRef.current = optionsRef.current.turnCount;
        answerIdAtSendRef.current = optionsRef.current.lastAnswer()?.turnId ?? null;
        // A take started while this one was transcribing must not capture the spoken answer.
        optionsRef.current.recorder.cancel();
        optionsRef.current.sendText(text.trim()).catch(() => fire("failed"));
        fire("transcribedText");
      }
      return true;
    },
    [fire],
  );

  const onPlaybackEnd = useCallback<PlaybackEndHandler>(
    (outcome) => {
      if (stateRef.current === "speaking")
        fire(outcome === "finished" ? "playbackEnded" : "failed");
    },
    [fire],
  );

  // biome-ignore lint/plugin: state-machine side effects on the browser recorder/audio, no framework equivalent
  useEffect(() => {
    if (!available) fire("stop");
  }, [available, fire]);

  // A transcript arriving after unmount must not be sent by the stale closure.
  // biome-ignore lint/plugin: marks the loop idle when the body unmounts
  useEffect(
    () => () => {
      stateRef.current = "idle";
    },
    [],
  );

  const previousStateRef = useRef<HandsFreeState>("idle");
  // biome-ignore lint/plugin: releases mic and speaker when the mode ends
  useEffect(() => {
    const released = (value: HandsFreeState) => value === "idle" || value === "failed";
    if (released(state) && !released(previousStateRef.current)) {
      optionsRef.current.recorder.cancel();
      optionsRef.current.speech.stop();
    }
    previousStateRef.current = state;
  }, [state]);

  // biome-ignore lint/plugin: a new take starts with a fresh pause detector
  useEffect(() => {
    if (state === "listening" && recording) silenceRef.current = INITIAL_SILENCE_STATE;
  }, [state, recording]);

  // biome-ignore lint/plugin: (re)opens the mic whenever listening has nothing recording
  useEffect(() => {
    if (state === "listening" && !recording && !pending && !failed) {
      optionsRef.current.recorder.start();
    }
  }, [state, recording, pending, failed]);

  const previousFailedRef = useRef(false);
  // biome-ignore lint/plugin: turns a recorder failure into a visible stop
  useEffect(() => {
    if (failed && !previousFailedRef.current && stateRef.current !== "idle") {
      fire("failed");
    }
    previousFailedRef.current = failed;
  }, [failed, fire]);

  // biome-ignore lint/plugin: reads the answer aloud once the stream that started after the send has ended
  useEffect(() => {
    if (streaming) streamSeenRef.current = true;
    // skip: only the waiting state reacts to the stream
    if (state !== "waiting") return;
    if (streamFailed) {
      fire("failed");
      // skip: failure event already fired
      return;
    }
    // A fast stream can start and finish between two renders, so a "done" status or new turns also prove it ran.
    const streamRan = streamSeenRef.current || streamDone || turnCount > turnCountAtSendRef.current;
    // skip: answer not finished streaming yet
    if (streaming || !streamRan) return;
    const answer = optionsRef.current.lastAnswer();
    // The newest text answer of an earlier turn is not this turn's answer (aborted or tool-only turn).
    if (answer === null || answer.turnId === answerIdAtSendRef.current) {
      fire("noAnswer");
      // skip: no-answer event already fired
      return;
    }
    // Before toggle: an answer with nothing to read reports its playback end synchronously.
    fire("answerReady");
    optionsRef.current.speech.toggle(answer.turnId, answer.text);
  }, [state, streaming, streamFailed, streamDone, turnCount, fire]);

  // biome-ignore lint/plugin: bounded wait for the answer, no framework equivalent
  // biome-ignore lint/correctness/useExhaustiveDependencies: turnCount and streaming only restart the idle window
  useEffect(() => {
    // skip: only the waiting state has a deadline
    if (state !== "waiting") return;
    const timer = setTimeout(() => fire("failed"), HANDS_FREE_ANSWER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state, fire, turnCount, streaming]);

  const running = state !== "idle";
  // biome-ignore lint/plugin: document key listener, no framework equivalent
  useEffect(() => {
    // skip: listener only while the loop runs
    if (!running) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // skip: only Escape stops the loop
      if (event.key !== "Escape") return;
      // Capture on window, before the dialog layer sees it: Escape ends the mode, it must not also close the panel.
      event.stopPropagation();
      // Also marks it handled for the window-level Escape listeners on the same target.
      event.preventDefault();
      fire("stop");
    };
    return listenOnWindows(windowsOf(owner), "keydown", onKeyDown, true);
  }, [running, owner, fire]);

  return { state, toggle, feedLevel, onTranscript, onPlaybackEnd };
}
