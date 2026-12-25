// @runtime client
// Shared attachment identity + policy constants for ai-agent's opt-in
// attachments feature — imported by the web composer (web/), the client-
// safe reducer (lib/attachment-state.ts) AND the server feature
// (attachments-feature.ts, feature.ts). No DOM, no Node-only imports.

import type { ContentInputMimeType } from "@cosmicdrift/kumiko-ai-foundation";

export const AI_AGENT_ATTACHMENTS_FEATURE_NAME = "ai-agent-attachments";
export const ATTACHMENT_ENTITY_NAME = "ai-agent-attachment";
export const ATTACHMENT_FILE_FIELD = "file";
export const ATTACH_QN = "ai-agent-attachments:write:attach";
export const ATTACHMENT_POLICY_QN = "ai-agent:query:attachment-policy";
export const ATTACHMENT_STATUS_QN = "ai-agent:query:attachment-status";

const KIB = 1024;
const MIB = 1024 * KIB;

// Office document types no LLM provider ever accepts as native input — they
// only ever reach the model via document-ingest (see resolveAttachmentDelivery),
// so they intentionally live outside kumiko-ai-foundation's ContentInputMimeType
// (that union enumerates provider-native content-block mime types only).
export const AI_AGENT_INGEST_ONLY_MIME_TYPES = [
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
] as const;
export type AttachmentMimeType =
  ContentInputMimeType | (typeof AI_AGENT_INGEST_ONLY_MIME_TYPES)[number];

export type AttachmentTypeSpec = {
  readonly extension: string;
  readonly mimeType: AttachmentMimeType;
  readonly maxBytes: number;
};

export const AI_AGENT_ATTACHMENT_TYPES: readonly AttachmentTypeSpec[] = [
  { extension: "pdf", mimeType: "application/pdf", maxBytes: 18 * MIB },
  { extension: "png", mimeType: "image/png", maxBytes: 5 * MIB },
  { extension: "jpg", mimeType: "image/jpeg", maxBytes: 5 * MIB },
  { extension: "jpeg", mimeType: "image/jpeg", maxBytes: 5 * MIB },
  { extension: "webp", mimeType: "image/webp", maxBytes: 5 * MIB },
  { extension: "gif", mimeType: "image/gif", maxBytes: 5 * MIB },
  { extension: "txt", mimeType: "text/plain", maxBytes: 512 * KIB },
  { extension: "csv", mimeType: "text/csv", maxBytes: 512 * KIB },
  {
    extension: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    maxBytes: 18 * MIB,
  },
  { extension: "doc", mimeType: "application/msword", maxBytes: 18 * MIB },
];

export const AI_AGENT_ATTACHMENT_EXTENSIONS: readonly string[] = AI_AGENT_ATTACHMENT_TYPES.map(
  (type) => type.extension,
);

export function attachmentTypeForExtension(extension: string): AttachmentTypeSpec | undefined {
  const normalized = extension.toLowerCase();
  return AI_AGENT_ATTACHMENT_TYPES.find((type) => type.extension === normalized);
}

/** True when `mimeType` is one the current LLM provider can read natively —
 *  a type predicate (not just a boolean) so callers narrow `AttachmentMimeType`
 *  down to `ContentInputMimeType` for free before building a provider
 *  ContentBlock. Shared by the attach-time reject, the attachment-policy
 *  query, `resolveAttachmentDelivery`, and replay-time placeholder
 *  degradation, so none of them can disagree about what "native" means. */
export function isAttachmentMimeTypeSupported(
  mimeType: AttachmentMimeType,
  providerInputMimeTypes: readonly ContentInputMimeType[],
): mimeType is ContentInputMimeType {
  return providerInputMimeTypes.some((provided) => provided === mimeType);
}

export const ATTACHMENT_DELIVERIES = ["native", "ingest", "tool"] as const;
export type AttachmentDelivery = (typeof ATTACHMENT_DELIVERIES)[number];

/** Single source of truth for how an attachment's bytes would reach the
 *  model: natively (the current LLM provider reads the mimeType directly)
 *  wins over document-ingest (a mounted provider can extract text from it),
 *  and `"tool"` means only a tool can read it (the model gets no bytes);
 *  `undefined` means none of these — the type isn't currently attachable at
 *  all. Shared by attach's validation, the policy/status queries, and the
 *  replay resolver, so a provider switch or a document-ingest-foundation
 *  mount/unmount changes all four the same way. */
export function resolveAttachmentDelivery(args: {
  readonly mimeType: AttachmentMimeType;
  readonly providerInputMimeTypes: readonly ContentInputMimeType[];
  readonly ingestibleMimeTypes: ReadonlySet<string>;
  readonly toolReadableMimeTypes: ReadonlySet<string>;
}): AttachmentDelivery | undefined {
  if (isAttachmentMimeTypeSupported(args.mimeType, args.providerInputMimeTypes)) return "native";
  if (args.ingestibleMimeTypes.has(args.mimeType)) return "ingest";
  if (args.toolReadableMimeTypes.has(args.mimeType)) return "tool";
  return undefined;
}

export type EffectiveAttachmentType = AttachmentTypeSpec & {
  readonly delivery: AttachmentDelivery;
};

/** The static type list narrowed to what's currently attachable at all —
 *  native ∪ ingestible, each row tagged with how it would be delivered —
 *  what the composer's upload zone accept-list and the attach-time reject
 *  both need. `ingestibleMimeTypes` is empty when document-ingest-foundation
 *  isn't mounted, so this degrades to the native-only list. */
export function effectiveAttachmentTypes(
  providerInputMimeTypes: readonly ContentInputMimeType[],
  ingestibleMimeTypes: ReadonlySet<string> = new Set(),
  toolReadableMimeTypes: ReadonlySet<string> = new Set(),
): readonly EffectiveAttachmentType[] {
  const result: EffectiveAttachmentType[] = [];
  for (const type of AI_AGENT_ATTACHMENT_TYPES) {
    const delivery = resolveAttachmentDelivery({
      mimeType: type.mimeType,
      providerInputMimeTypes,
      ingestibleMimeTypes,
      toolReadableMimeTypes,
    });
    if (delivery !== undefined) result.push({ ...type, delivery });
  }
  return result;
}

// Field-level cap: the largest single type (PDF) — per-type caps below are
// still the ones enforced by the attach handler.
export const AI_AGENT_ATTACHMENT_FIELD_MAX_SIZE = "18mb";

// Caps the ingested text block's size — a scanned/OCR'd document can produce
// far more text than fits a reasonable prompt budget; a visible truncation
// marker beats silently blowing the provider's context window.
export const MAX_INGESTED_TEXT_CHARS = 200_000;

// Every stream:turn replays all ingested text again, so the per-attachment cap alone lets ten
// small DOCX files add up to ~500k tokens per turn. Beyond this sum the replay truncates visibly.
export const MAX_INGESTED_TEXT_CHARS_PER_CONVERSATION = 400_000;

export const MAX_ATTACHMENT_FILE_NAME_CHARS = 120;

export const MAX_ATTACHMENTS_PER_CONVERSATION = 10;
// Every stream:turn resends every attachment of the history as base64 again
// (Anthropic's request-body limit is 32 MB) — an unsendable history would
// block the conversation permanently, so the conversation-wide budget stays
// well under that ceiling.
export const MAX_ATTACHMENT_BYTES_PER_CONVERSATION = 18 * MIB;

export type AttachmentPolicy = {
  readonly enabled: boolean;
  readonly types: readonly EffectiveAttachmentType[];
  readonly maxAttachmentsPerConversation: number;
  readonly maxBytesPerConversation: number;
};

export type AttachmentRef = {
  readonly id: string;
  /** Stored file behind the attachment, set when a turn is sent; absent on older turns. */
  readonly fileRefId?: string;
  readonly fileName: string;
  readonly mimeType: AttachmentMimeType;
  readonly size: number;
};

const ATTACHMENT_LABEL_PATTERN = /^attachment:[1-9]\d*$/;

export function attachmentLabel(position: number): string {
  return `attachment:${position}`;
}

export function attachmentLabelMarker(position: number): string {
  return `[${attachmentLabel(position)}]`;
}

/** Exact match only: a label embedded in longer text is a plain string, never a reference. */
export function isAttachmentLabel(value: unknown): value is string {
  return typeof value === "string" && ATTACHMENT_LABEL_PATTERN.test(value);
}

type TurnWithAttachments = {
  readonly payload: {
    readonly kind: string;
    readonly attachments?: readonly AttachmentRef[];
  };
};

/** Attachment ids in label order: label `attachment:N` belongs to index N-1. Only attachments
 *  persisted on a turn count, so a label never shifts once the conversation has used it. */
export function attachmentIdsInLabelOrder(history: readonly TurnWithAttachments[]): string[] {
  const ids: string[] = [];
  for (const turn of history) {
    if (turn.payload.kind !== "text") continue;
    for (const attachment of turn.payload.attachments ?? []) ids.push(attachment.id);
  }
  return ids;
}

export function attachmentIdByLabel(
  history: readonly TurnWithAttachments[],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  attachmentIdsInLabelOrder(history).forEach((id, index) => {
    map.set(attachmentLabel(index + 1), id);
  });
  return map;
}

export function attachmentRefByLabel(
  history: readonly TurnWithAttachments[],
): ReadonlyMap<string, AttachmentRef> {
  const map = new Map<string, AttachmentRef>();
  let position = 0;
  for (const turn of history) {
    if (turn.payload.kind !== "text") continue;
    for (const attachment of turn.payload.attachments ?? []) {
      position += 1;
      map.set(attachmentLabel(position), attachment);
    }
  }
  return map;
}

export const ATTACHMENT_STATUS_STATES = ["ready", "reading", "failed"] as const;
export type AttachmentStatusState = (typeof ATTACHMENT_STATUS_STATES)[number];

// A document-ingest provider's own failure message (e.g. a parser's raw
// `err.message`) can carry service hostnames, file paths, or other operator
// detail — it's stored as-is in `documentExtract.meta` for server-side
// diagnostics, but never crosses to a client. Every ingest failure reported
// to a caller — `attachment-status` and `stream:turn`'s `attachmentIngestFailed`
// reject alike — carries this fixed tag instead; the composer maps it to its
// own localized `agent.attachment_ingest_failed` copy.
export const INGEST_FAILURE_REASON = "ingest_failed";

/** One entry per requested id the caller actually owns — a foreign or
 *  unknown id is simply absent from the response array (see feature.ts'
 *  `attachment-status` handler), never a distinguishable "not found" vs
 *  "forbidden" outcome. `delivery` is `"unsupported"` when the mimeType is
 *  neither native for the current provider nor ingestible (e.g. after a
 *  provider switch or document-ingest-foundation being unmounted) — always
 *  paired with `state: "failed"`. `error`, when present, is always
 *  `INGEST_FAILURE_REASON` or another fixed, non-leaking tag — never a raw
 *  provider error message. */
export type AttachmentStatusEntry = {
  readonly id: string;
  readonly delivery: AttachmentDelivery | "unsupported";
  readonly state: AttachmentStatusState;
  readonly error?: string;
};
