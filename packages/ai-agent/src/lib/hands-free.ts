// @runtime client
export type HandsFreeState =
  "idle" | "listening" | "transcribing" | "waiting" | "speaking" | "failed";

export type HandsFreeEvent =
  | "start"
  | "stop"
  | "speechEnded"
  | "transcribedEmpty"
  | "transcribedText"
  | "answerReady"
  | "noAnswer"
  | "playbackEnded"
  | "failed";

type Transitions = Partial<Record<HandsFreeEvent, HandsFreeState>>;

// "stop" resets every state and "failed" reaches "failed" from every running state, so both are handled before the lookup.
const TRANSITIONS: Record<HandsFreeState, Transitions> = {
  idle: { start: "listening" },
  // The 120 s hard stop delivers a transcript while still "listening".
  listening: {
    speechEnded: "transcribing",
    transcribedEmpty: "listening",
    transcribedText: "waiting",
  },
  transcribing: { transcribedEmpty: "listening", transcribedText: "waiting" },
  waiting: { answerReady: "speaking", noAnswer: "failed" },
  speaking: { playbackEnded: "listening" },
  // Stays visible until the user leaves it: "start" retries, "stop" dismisses.
  failed: { start: "listening" },
};

/** Pure transition table; an event that does not apply to the current state leaves it unchanged. */
export function nextHandsFreeState(state: HandsFreeState, event: HandsFreeEvent): HandsFreeState {
  if (event === "stop") return "idle";
  if (event === "failed") return state === "idle" ? state : "failed";
  return TRANSITIONS[state][event] ?? state;
}

/** Level above which the mic is treated as hearing speech. */
export const SPEECH_LEVEL_THRESHOLD = 0.04;
/** Quiet time after speech that ends the utterance. */
export const SILENCE_STOP_MS = 1200;

export type SilenceState = {
  readonly heardSpeech: boolean;
  readonly quietSince: number | null;
};

export const INITIAL_SILENCE_STATE: SilenceState = { heardSpeech: false, quietSince: null };

/** Feeds one level sample at `nowMs`; `stop` turns true once speech was followed by SILENCE_STOP_MS of quiet. */
export function advanceSilence(
  state: SilenceState,
  level: number,
  nowMs: number,
): { readonly state: SilenceState; readonly stop: boolean } {
  if (level > SPEECH_LEVEL_THRESHOLD) {
    return { state: { heardSpeech: true, quietSince: null }, stop: false };
  }
  if (!state.heardSpeech) return { state, stop: false };
  const quietSince = state.quietSince ?? nowMs;
  return {
    state: { heardSpeech: true, quietSince },
    stop: nowMs - quietSince >= SILENCE_STOP_MS,
  };
}
