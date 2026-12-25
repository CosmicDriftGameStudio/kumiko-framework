import { describe, expect, test } from "bun:test";
import {
  advanceSilence,
  type HandsFreeEvent,
  type HandsFreeState,
  INITIAL_SILENCE_STATE,
  nextHandsFreeState,
  SILENCE_STOP_MS,
  type SilenceState,
  SPEECH_LEVEL_THRESHOLD,
} from "../hands-free.ts";

describe("nextHandsFreeState", () => {
  test("one full round trip", () => {
    const events: readonly HandsFreeEvent[] = [
      "start",
      "speechEnded",
      "transcribedText",
      "answerReady",
      "playbackEnded",
    ];
    const visited: HandsFreeState[] = [];
    let state: HandsFreeState = "idle";
    for (const event of events) {
      state = nextHandsFreeState(state, event);
      visited.push(state);
    }
    expect(visited).toEqual(["listening", "transcribing", "waiting", "speaking", "listening"]);
  });

  test("an empty transcript goes back to listening; a missing answer is a visible failure", () => {
    expect(nextHandsFreeState("transcribing", "transcribedEmpty")).toBe("listening");
    expect(nextHandsFreeState("waiting", "noAnswer")).toBe("failed");
  });

  test("failed is left by start (retry) or stop (dismiss) only", () => {
    expect(nextHandsFreeState("failed", "start")).toBe("listening");
    expect(nextHandsFreeState("failed", "stop")).toBe("idle");
    expect(nextHandsFreeState("failed", "answerReady")).toBe("failed");
    expect(nextHandsFreeState("failed", "transcribedText")).toBe("failed");
  });

  test("stop ends every state; failed reaches failed from every running state", () => {
    for (const state of [
      "idle",
      "listening",
      "transcribing",
      "waiting",
      "speaking",
      "failed",
    ] as const) {
      expect(nextHandsFreeState(state, "stop")).toBe("idle");
      expect(nextHandsFreeState(state, "failed")).toBe(state === "idle" ? "idle" : "failed");
    }
    expect(nextHandsFreeState("idle", "playbackEnded")).toBe("idle");
    expect(nextHandsFreeState("speaking", "speechEnded")).toBe("speaking");
  });
});

describe("advanceSilence", () => {
  const LOUD = SPEECH_LEVEL_THRESHOLD + 0.1;
  function run(samples: readonly (readonly [level: number, at: number])[]): number | null {
    let state: SilenceState = INITIAL_SILENCE_STATE;
    for (const [level, at] of samples) {
      const step = advanceSilence(state, level, at);
      state = step.state;
      if (step.stop) return at;
    }
    return null;
  }

  test("quiet before any speech never stops", () => {
    expect(run([0, 1000, 5000, 60_000].map((at) => [0, at] as const))).toBeNull();
  });

  test("stops exactly SILENCE_STOP_MS after the last loud sample", () => {
    expect(
      run([
        [LOUD, 0],
        [LOUD, 100],
        [0, 200],
        [0, 200 + SILENCE_STOP_MS - 1],
        [0, 200 + SILENCE_STOP_MS],
      ]),
    ).toBe(200 + SILENCE_STOP_MS);
  });

  test("speech inside the pause restarts the quiet clock", () => {
    expect(
      run([
        [LOUD, 0],
        [0, 100],
        [LOUD, 1000],
        [0, 1100],
        [0, 1100 + SILENCE_STOP_MS - 1],
      ]),
    ).toBeNull();
  });
});
