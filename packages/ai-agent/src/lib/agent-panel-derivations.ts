// @runtime client
import type { StreamStatus } from "@cosmicdrift/kumiko-renderer";
import type { DispatcherError } from "@cosmicdrift/kumiko-renderer/headless";
import type { AttachmentPolicy } from "../attachments.ts";
import type { AgentTurn, ErrorTurnPayload } from "../types.ts";
import type { HandsFreeState } from "./hands-free.ts";
import type { Translate } from "./translate.ts";

export function isCameraAvailable(policy: AttachmentPolicy | null): boolean {
  return policy?.enabled === true && policy.types.some((type) => type.mimeType === "image/jpeg");
}

export function micTitle(
  t: Translate,
  dictation: { readonly pending: boolean; readonly recording: boolean },
): string {
  if (dictation.pending) {
    return t("ai-agent:ui.voiceTranscribing");
  }
  return dictation.recording ? t("ai-agent:ui.voiceStop") : t("ai-agent:ui.voiceStart");
}

/** A retry can fail before it persists a turn; the last error turn then belongs to an older failure. */
export function errorTurnOfFailure(
  error: DispatcherError | null,
  turnPersistedSinceSend: boolean,
  lastTurn: AgentTurn | undefined,
): ErrorTurnPayload | undefined {
  if (error === null || !turnPersistedSinceSend) {
    return undefined;
  }
  const payload = lastTurn?.payload;
  return payload?.kind === "error" && payload.reason === error.i18nKey ? payload : undefined;
}

export function isAwaitingFirstToken(status: StreamStatus, streamDraft: string): boolean {
  return status === "streaming" && streamDraft.length === 0;
}

/** The pending line counts as content, so the empty state never shows while the first token is awaited. */
export function hasTranscriptContent(
  turns: readonly AgentTurn[],
  streamDraft: string,
  status: StreamStatus,
): boolean {
  return turns.length > 0 || streamDraft.length > 0 || isAwaitingFirstToken(status, streamDraft);
}

export function isTranscriptEmpty(parts: {
  readonly turns: readonly AgentTurn[];
  readonly streamDraft: string;
  readonly status: StreamStatus;
  readonly error: DispatcherError | null;
  readonly loadError: DispatcherError | null;
}): boolean {
  return (
    !hasTranscriptContent(parts.turns, parts.streamDraft, parts.status) &&
    parts.error === null &&
    parts.loadError === null
  );
}

export function appendDictationTranscript(current: string, transcript: string): string {
  return current.length === 0 ? transcript : `${current} ${transcript}`;
}

export function isHandsFreeAvailable(parts: {
  readonly optedIn: boolean;
  readonly voiceAvailable: boolean;
  readonly recorderSupported: boolean;
  readonly speechEnabled: boolean;
  readonly open: boolean;
  readonly minimized: boolean;
}): boolean {
  return (
    parts.optedIn &&
    parts.voiceAvailable &&
    parts.recorderSupported &&
    parts.speechEnabled &&
    parts.open &&
    !parts.minimized
  );
}

export function isHandsFreeEngaged(state: HandsFreeState): boolean {
  return state !== "idle" && state !== "failed";
}
