import { describe, expect, test } from "bun:test";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import type { AttachmentPolicy } from "../../attachments.ts";
import type { AgentTurn, ErrorTurnPayload } from "../../types.ts";
import {
  appendDictationTranscript,
  errorTurnOfFailure,
  hasTranscriptContent,
  isAwaitingFirstToken,
  isCameraAvailable,
  isHandsFreeAvailable,
  isHandsFreeEngaged,
  isTranscriptEmpty,
  micTitle,
} from "../agent-panel-derivations.ts";

const REASON = "agent.provider_rate_limited";

function policy(enabled: boolean, mimeType: string): AttachmentPolicy {
  return {
    enabled,
    types: [{ mimeType, extension: ".x", delivery: "native" }],
    maxAttachmentsPerConversation: 1,
    maxBytesPerConversation: 1,
    // @cast-boundary test-fixture — only the fields the derivation reads
  } as unknown as AttachmentPolicy;
}

function dispatcherError(i18nKey: string): DispatcherError {
  // @cast-boundary test-fixture — only i18nKey is read
  return { i18nKey } as unknown as DispatcherError;
}

function turn(id: string, payload: AgentTurn["payload"]): AgentTurn {
  return {
    id,
    conversationId: "c",
    seq: 1,
    role: "assistant",
    kind: payload.kind,
    payload,
  } as AgentTurn;
}

const errorPayload: ErrorTurnPayload = {
  kind: "error",
  reason: REASON,
  message: "m",
  retryAfterSeconds: 3,
};
const errorTurn = turn("e1", errorPayload);
const userTurn = turn("u1", { kind: "text", text: "hi" });

describe("isCameraAvailable", () => {
  test("needs an enabled policy with a jpeg type", () => {
    expect(isCameraAvailable(null)).toBe(false);
    expect(isCameraAvailable(policy(false, "image/jpeg"))).toBe(false);
    expect(isCameraAvailable(policy(true, "application/pdf"))).toBe(false);
    expect(isCameraAvailable(policy(true, "image/jpeg"))).toBe(true);
  });
});

describe("micTitle", () => {
  const t = (key: string) => key;
  test("pending wins over recording", () => {
    expect(micTitle(t, { pending: true, recording: true })).toBe("ai-agent:ui.voiceTranscribing");
    expect(micTitle(t, { pending: false, recording: true })).toBe("ai-agent:ui.voiceStop");
    expect(micTitle(t, { pending: false, recording: false })).toBe("ai-agent:ui.voiceStart");
  });
});

describe("errorTurnOfFailure", () => {
  test("only an error turn of this failure explains it", () => {
    expect(errorTurnOfFailure(dispatcherError(REASON), true, errorTurn)).toBe(errorPayload);
    expect(errorTurnOfFailure(null, true, errorTurn)).toBeUndefined();
    expect(errorTurnOfFailure(dispatcherError(REASON), false, errorTurn)).toBeUndefined();
    expect(errorTurnOfFailure(dispatcherError("other"), true, errorTurn)).toBeUndefined();
    expect(errorTurnOfFailure(dispatcherError(REASON), true, userTurn)).toBeUndefined();
    expect(errorTurnOfFailure(dispatcherError(REASON), true, undefined)).toBeUndefined();
  });
});

describe("transcript emptiness", () => {
  test("hasTranscriptContent counts turns, the stream draft and the wait for the first token", () => {
    expect(hasTranscriptContent([], "", "idle")).toBe(false);
    expect(hasTranscriptContent([userTurn], "", "idle")).toBe(true);
    expect(hasTranscriptContent([], "draft", "idle")).toBe(true);
    expect(hasTranscriptContent([], "", "streaming")).toBe(true);
  });

  test("isTranscriptEmpty is false once anything is shown, including errors", () => {
    const empty = {
      turns: [],
      streamDraft: "",
      status: "idle" as const,
      error: null,
      loadError: null,
    };
    expect(isTranscriptEmpty(empty)).toBe(true);
    expect(isTranscriptEmpty({ ...empty, status: "streaming" })).toBe(false);
    expect(isTranscriptEmpty({ ...empty, turns: [userTurn] })).toBe(false);
    expect(isTranscriptEmpty({ ...empty, streamDraft: "x" })).toBe(false);
    expect(isTranscriptEmpty({ ...empty, error: dispatcherError("e") })).toBe(false);
    expect(isTranscriptEmpty({ ...empty, loadError: dispatcherError("e") })).toBe(false);
  });

  test("isAwaitingFirstToken holds only while streaming without a draft", () => {
    expect(isAwaitingFirstToken("streaming", "")).toBe(true);
    expect(isAwaitingFirstToken("streaming", "x")).toBe(false);
    expect(isAwaitingFirstToken("idle", "")).toBe(false);
  });
});

describe("appendDictationTranscript", () => {
  test("separates a transcript from existing input with one space", () => {
    expect(appendDictationTranscript("", "hello")).toBe("hello");
    expect(appendDictationTranscript("typed", "hello")).toBe("typed hello");
  });
});

describe("isHandsFreeAvailable", () => {
  const all = {
    optedIn: true,
    voiceAvailable: true,
    recorderSupported: true,
    speechEnabled: true,
    open: true,
    minimized: false,
  };
  test("needs every precondition and a visible panel", () => {
    expect(isHandsFreeAvailable(all)).toBe(true);
    expect(isHandsFreeAvailable({ ...all, optedIn: false })).toBe(false);
    expect(isHandsFreeAvailable({ ...all, voiceAvailable: false })).toBe(false);
    expect(isHandsFreeAvailable({ ...all, recorderSupported: false })).toBe(false);
    expect(isHandsFreeAvailable({ ...all, speechEnabled: false })).toBe(false);
    expect(isHandsFreeAvailable({ ...all, open: false })).toBe(false);
    expect(isHandsFreeAvailable({ ...all, minimized: true })).toBe(false);
  });
});

describe("isHandsFreeEngaged", () => {
  test("idle and failed are not engaged", () => {
    expect(isHandsFreeEngaged("idle")).toBe(false);
    expect(isHandsFreeEngaged("failed")).toBe(false);
    expect(isHandsFreeEngaged("listening")).toBe(true);
    expect(isHandsFreeEngaged("speaking")).toBe(true);
  });
});
