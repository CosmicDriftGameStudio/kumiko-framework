// @runtime client
// Client-safe reducer over the composer's in-flight attachment list. No DOM:
// File/FormData/fetch stay in web/ — this module only tracks upload status
// so both the web composer and its unit tests can drive it without a browser.

import type {
  AttachmentPolicy,
  AttachmentRef,
  AttachmentStatusEntry,
  AttachmentStatusState,
} from "../attachments.ts";
import { ATTACHMENT_ENTITY_NAME, ATTACHMENT_FILE_FIELD } from "../attachments.ts";

export const ATTACHMENT_UPLOAD_STATUSES = ["uploading", "ready", "error"] as const;
export type AttachmentUploadStatus = (typeof ATTACHMENT_UPLOAD_STATUSES)[number];

// How long the composer waits for a document-ingest delivery before treating it
// as stalled — an extract that's still missing past this point gets the
// timeout message instead of spinning forever (e.g. a silently-skipped
// ingest never writes a documentExtract row, see resolveIngestReadiness).
export const ATTACHMENT_READING_TIMEOUT_MS = 60_000;

export type AttachmentReadState = {
  readonly state: AttachmentStatusState;
  // epoch ms of the first status answer that reported "reading" — the basis for the
  // timeout check, not the answer's own timestamp.
  readonly since: number;
  readonly error?: string;
};

export type AttachmentUploadState = {
  readonly localId: string;
  readonly fileName: string;
  readonly status: AttachmentUploadStatus;
  readonly attachment?: AttachmentRef;
  readonly error?: string;
  // Present only for a "ready" upload whose delivery is "ingest" — native
  // and unsupported deliveries never gate Send, so they never carry this.
  readonly readState?: AttachmentReadState;
};

export function acceptedExtensions(policy: AttachmentPolicy): readonly string[] {
  return policy.types.map((type) => type.extension);
}

/** Multipart fields for a pending `POST /api/files` upload (no entityId: the
 *  attachment record does not exist yet) — the attachment entity + field the
 *  framework's upload route validates against (accept/maxSize). */
export function buildAttachUploadFields(): {
  readonly entityType: string;
  readonly fieldName: string;
} {
  return {
    entityType: ATTACHMENT_ENTITY_NAME,
    fieldName: ATTACHMENT_FILE_FIELD,
  };
}

export function startAttachmentUpload(localId: string, fileName: string): AttachmentUploadState {
  return { localId, fileName, status: "uploading" };
}

/** `policy` is the same `attachment-policy` query result the composer already
 *  holds for its accept-list — looking delivery up there (instead of a fresh
 *  round-trip) means a native attachment gains no `readState` and never
 *  gates Send, so a deployment without document-ingest-foundation mounted
 *  sees literally zero behavior change (policy.types never contains an
 *  "ingest" row then). Falls back to no gate when the type isn't in the
 *  policy at all (can't happen via the composer's own accept-list, but a
 *  future non-composer caller shouldn't get stuck reading forever). */
export function completeAttachmentUpload(
  state: AttachmentUploadState,
  attachment: AttachmentRef,
  policy: AttachmentPolicy | null,
  now: number,
): AttachmentUploadState {
  const delivery = policy?.types.find((type) => type.mimeType === attachment.mimeType)?.delivery;
  return {
    ...state,
    status: "ready",
    attachment,
    ...(delivery === "ingest" && { readState: { state: "reading", since: now } }),
  };
}

export function failAttachmentUpload(
  state: AttachmentUploadState,
  error: string,
): AttachmentUploadState {
  return { ...state, status: "error", error };
}

export function removeAttachmentUpload(
  states: readonly AttachmentUploadState[],
  localId: string,
): readonly AttachmentUploadState[] {
  return states.filter((state) => state.localId !== localId);
}

export function replaceAttachmentUpload(
  states: readonly AttachmentUploadState[],
  localId: string,
  next: AttachmentUploadState,
): readonly AttachmentUploadState[] {
  return states.map((state) => (state.localId === localId ? next : state));
}

function isReadyWithAttachment(
  state: AttachmentUploadState,
): state is AttachmentUploadState & { attachment: AttachmentRef } {
  return state.status === "ready" && state.attachment !== undefined;
}

// The single source of truth for "does this attachment stop the user from
// sending right now" — reading (including a timed-out read: the timeout only
// changes what the composer shows, not whether the server would still 422
// it) and a terminal ingest failure both qualify. A failure additionally
// needs the visible dismiss action (agent-layer.tsx) since nothing else ever
// clears it — unlike "reading", which resolves on its own once the status
// reports ready or failed.
function blocksSend(state: AttachmentUploadState): boolean {
  return state.readState?.state === "reading" || state.readState?.state === "failed";
}

// Never a claim to fall back on: an attachment still `blocksSend` (reading or
// failed) is excluded here too, so even a caller that skips the Send-button
// disabled check can't slip a not-yet-ready or failed id into `stream:turn` —
// it would either reject the whole turn (`attachmentIngestFailed`) or 422 it
// (`attachmentNotReady`).
export function readyAttachmentIds(states: readonly AttachmentUploadState[]): readonly string[] {
  return states
    .filter(isReadyWithAttachment)
    .filter((state) => !blocksSend(state))
    .map((state) => state.attachment.id);
}

/** Merges a fresh `attachment-status` answer into the upload list. Only rows
 *  for an ingest delivery gain/keep a `readState` — a status entry for a
 *  native or unsupported delivery is ignored so `readState` stays the
 *  single "does this gate Send" signal. `since` is preserved across answers
 *  once a state first turns "reading", so a later answer can't push the
 *  timeout window back out. */
export function applyAttachmentStatus(
  states: readonly AttachmentUploadState[],
  entries: readonly AttachmentStatusEntry[],
  now: number,
): readonly AttachmentUploadState[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return states.map((state) => {
    if (!isReadyWithAttachment(state)) return state;
    const entry = byId.get(state.attachment.id);
    if (entry === undefined || entry.delivery !== "ingest") return state;
    const since = state.readState?.state === "reading" ? state.readState.since : now;
    return {
      ...state,
      readState: {
        state: entry.state,
        since,
        ...(entry.error !== undefined && { error: entry.error }),
      },
    };
  });
}

/** Ids still needing a status — an ingest delivery not yet "ready"/"failed". */
export function attachmentIdsAwaitingRead(
  states: readonly AttachmentUploadState[],
): readonly string[] {
  return states
    .filter(isReadyWithAttachment)
    .filter((state) => state.readState?.state === "reading")
    .map((state) => state.attachment.id);
}

/** Full states still being read (for per-attachment badges) — a superset of
 *  `attachmentIdsAwaitingRead`, which only needs the ids for the next query. */
export function readingAttachmentReads(
  states: readonly AttachmentUploadState[],
): readonly AttachmentUploadState[] {
  return states.filter((state) => state.readState?.state === "reading");
}

export function isAttachmentReadingTimedOut(
  state: AttachmentUploadState,
  now: number,
  timeoutMs: number = ATTACHMENT_READING_TIMEOUT_MS,
): boolean {
  return state.readState?.state === "reading" && now - state.readState.since >= timeoutMs;
}

/** Send stays disabled while any attachment `blocksSend` — reading (a
 *  timed-out read included: the server would still 422 it as
 *  attachmentNotReady) or a terminal ingest failure. Never a silent
 *  degrade-and-send: the composer surfaces a dismiss action for the
 *  timed-out/failed cases (agent-layer.tsx) so the user isn't stuck once one
 *  fires — either remove the offending attachment or wait it out. */
export function hasBlockingAttachmentReads(states: readonly AttachmentUploadState[]): boolean {
  return states.some(blocksSend);
}

export function hasUploadsInFlight(states: readonly AttachmentUploadState[]): boolean {
  return states.some((state) => state.status === "uploading");
}

export function failedAttachmentReads(
  states: readonly AttachmentUploadState[],
): readonly AttachmentUploadState[] {
  return states.filter((state) => state.readState?.state === "failed");
}
