import { useMutation, useNow, useQuery, useTranslation } from "@cosmicdrift/kumiko-renderer";
import {
  type ClipboardEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { AttachmentPolicy, AttachmentRef, AttachmentStatusEntry } from "../attachments.ts";
import { ATTACH_QN, ATTACHMENT_POLICY_QN, ATTACHMENT_STATUS_QN } from "../attachments.ts";
import {
  applyAttachmentStatus,
  attachmentIdsAwaitingRead,
  completeAttachmentUpload,
  failAttachmentUpload,
  hasBlockingAttachmentReads,
  hasUploadsInFlight,
  readyAttachmentIds,
  removeAttachmentUpload,
  replaceAttachmentUpload,
  startAttachmentUpload,
} from "../lib/attachment-state.ts";
import { uploadAttachmentFile } from "./attachment-upload.ts";
import { downscaleImageFile } from "./downscale-image.ts";
import type { ComposerDraft } from "./use-composer-draft.ts";

// The timeout hint must not depend on a status answer: a hanging status request would otherwise
// freeze the clock and the hint would never appear.
const ATTACHMENT_CLOCK_TICK_MS = 1_000;

// A lost live signal or a failed status request must not block sending for good, so a read in
// flight is also polled. Well below ATTACHMENT_READING_TIMEOUT_MS so the fallback acts before the
// timeout hint appears.
export const ATTACHMENT_STATUS_FALLBACK_POLL_MS = 15_000;

const FILES_DRAG_TYPE = "Files";

export type AgentAttachments = {
  readonly policy: AttachmentPolicy | null;
  readonly attachments: ComposerDraft["attachments"];
  /** Rejects on failure so `UploadZone` can show its own error line for the row. */
  readonly upload: (file: File) => Promise<void>;
  /** Like `upload`, but a failure becomes a visible entry instead of a rejection (camera, paste, drop). */
  readonly uploadReporting: (file: File) => Promise<void>;
  readonly dismiss: (localId: string) => void;
  /** Ids ready to send; removes only those, failed uploads stay visible. */
  readonly takeReadyIds: () => readonly string[];
  readonly readyCount: number;
  readonly blocking: boolean;
  /** Server-aligned clock that ticks while an upload or a read is in flight; `readState.since` is stamped from it. */
  readonly now: number;
  /** Drop target for the whole panel body; inert while attachments are disabled. */
  readonly dropTarget: {
    readonly dragging: boolean;
    readonly handlers: {
      readonly onDragEnter: (event: DragEvent) => void;
      readonly onDragOver: (event: DragEvent) => void;
      readonly onDragLeave: (event: DragEvent) => void;
      readonly onDrop: (event: DragEvent) => void;
    };
  };
  readonly onPaste: (event: ClipboardEvent) => void;
};

export function useAgentAttachments(
  draft: Pick<ComposerDraft, "attachments" | "setAttachments">,
  conversationId: string,
): AgentAttachments {
  const t = useTranslation();
  const { attachments, setAttachments } = draft;
  const [dragging, setDragging] = useState(false);
  // dragenter/dragleave also fire for every child element; a counter keeps the overlay from flickering.
  const dragDepth = useRef(0);
  const blocking = hasBlockingAttachmentReads(attachments) || hasUploadsInFlight(attachments);
  // Ids the composer still needs a fresh read on — set once at upload-time
  // from the policy's own delivery tag (see completeAttachmentUpload), so a
  // native-only deployment never triggers the status query at all.
  const pendingReadIds = attachmentIdsAwaitingRead(attachments);
  // A failed attachment blocks sending but no longer depends on the time.
  const awaitsClock = pendingReadIds.length > 0 || hasUploadsInFlight(attachments);
  const now = useNow(awaitsClock ? ATTACHMENT_CLOCK_TICK_MS : null);
  const nowRef = useRef(now);
  nowRef.current = now;

  // enabled stays false when ai-agent-attachments isn't mounted or no file
  // storage provider is configured — the toggle then never renders, so
  // "without an attachment the text flow stays unchanged" holds by default.
  const policyQuery = useQuery<AttachmentPolicy>(ATTACHMENT_POLICY_QN, {});
  const policy = policyQuery.data;
  const attachMutation = useMutation<AttachmentRef>(ATTACH_QN);

  const attachmentStatus = useQuery<{ readonly entries: readonly AttachmentStatusEntry[] }>(
    ATTACHMENT_STATUS_QN,
    { attachmentIds: pendingReadIds },
    {
      enabled: pendingReadIds.length > 0,
      live: true,
      refetchIntervalMs: ATTACHMENT_STATUS_FALLBACK_POLL_MS,
    },
  );

  // Must persist into state, not derive per render: pendingReadIds (the
  // query payload) is computed from this state, so deriving would drop a
  // ready id from the payload, lose its entry and flip it back to reading.
  // biome-ignore lint/plugin: merges the live job status into the client-local upload list
  useEffect(() => {
    // skip: no status fetched yet
    if (attachmentStatus.data === null) return;
    setAttachments((prev) =>
      applyAttachmentStatus(prev, attachmentStatus.data?.entries ?? [], nowRef.current),
    );
  }, [attachmentStatus.data, setAttachments]);

  const upload = useCallback(
    async (original: File) => {
      const localId = crypto.randomUUID();
      const attachmentId = crypto.randomUUID();
      setAttachments((prev) => [...prev, startAttachmentUpload(localId, original.name)]);
      try {
        // Every entry point (picker, paste, drop, camera) shares this, so a
        // full-resolution photo never goes out unscaled.
        const file = original.type.startsWith("image/")
          ? await downscaleImageFile(original)
          : original;
        const fileRefId = await uploadAttachmentFile(file);
        const result = await attachMutation.mutate({ attachmentId, fileRefId, conversationId });
        if (!result.isSuccess) {
          throw new Error(result.error.message);
        }
        setAttachments((prev) =>
          replaceAttachmentUpload(
            prev,
            localId,
            completeAttachmentUpload(
              prev.find((state) => state.localId === localId) ??
                startAttachmentUpload(localId, file.name),
              result.data,
              policy,
              nowRef.current,
            ),
          ),
        );
      } catch (cause) {
        // UploadZone shows its own error line for the row it started, so the entry must not linger.
        setAttachments((prev) => removeAttachmentUpload(prev, localId));
        throw cause;
      }
    },
    [attachMutation, conversationId, policy, setAttachments],
  );

  const showFailure = useCallback(
    (fileName: string, message: string) => {
      setAttachments((prev) => [
        ...prev,
        failAttachmentUpload(startAttachmentUpload(crypto.randomUUID(), fileName), message),
      ]);
    },
    [setAttachments],
  );

  const isAccepted = useCallback(
    (file: File) => policy?.types.some((type) => type.mimeType === file.type) === true,
    [policy],
  );

  // Paste and drop have no per-row error line of their own, so a failure becomes a visible entry.
  const uploadReporting = useCallback(
    async (file: File) => {
      try {
        await upload(file);
      } catch (cause) {
        showFailure(file.name, cause instanceof Error ? cause.message : String(cause));
      }
    },
    [upload, showFailure],
  );

  const onPaste = useCallback(
    (event: ClipboardEvent) => {
      // skip: attachments disabled, let the browser paste normally
      if (policy?.enabled !== true) return;
      const images: File[] = [];
      for (const item of Array.from(event.clipboardData.items)) {
        if (item.kind !== "file" || !item.type.startsWith("image/")) continue;
        const file = item.getAsFile();
        if (file !== null && isAccepted(file)) images.push(file);
      }
      // Only swallow the paste when an image was taken, so pasting text stays untouched.
      // skip: no image on the clipboard, let the browser paste text normally
      if (images.length === 0) return;
      event.preventDefault();
      for (const file of images) void uploadReporting(file);
    },
    [policy, isAccepted, uploadReporting],
  );

  const dropEnabled = policy?.enabled === true;
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes(FILES_DRAG_TYPE);

  const onDragEnter = (event: DragEvent) => {
    // skip: not a file drag, or drops are off
    if (!dropEnabled || !carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (event: DragEvent) => {
    // preventDefault is what makes the element a valid drop target.
    // skip: not a file drag, or drops are off
    if (!dropEnabled || !carriesFiles(event)) return;
    event.preventDefault();
  };
  const onDragLeave = (event: DragEvent) => {
    // skip: not a file drag, or drops are off
    if (!dropEnabled || !carriesFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (event: DragEvent) => {
    // skip: not a file drag, or drops are off
    if (!dropEnabled || !carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    for (const file of Array.from(event.dataTransfer.files)) {
      if (isAccepted(file)) {
        void uploadReporting(file);
      } else {
        showFailure(file.name, t("ai-agent:ui.dropTypeRejected"));
      }
    }
  };

  const dismiss = useCallback(
    (localId: string) => {
      setAttachments((prev) => removeAttachmentUpload(prev, localId));
    },
    [setAttachments],
  );

  const takeReadyIds = useCallback(() => {
    const ids = readyAttachmentIds(attachments);
    setAttachments((prev) =>
      prev.filter((state) => state.attachment === undefined || !ids.includes(state.attachment.id)),
    );
    return ids;
  }, [attachments, setAttachments]);

  return {
    policy,
    attachments,
    upload,
    uploadReporting,
    dismiss,
    takeReadyIds,
    readyCount: readyAttachmentIds(attachments).length,
    blocking,
    now,
    dropTarget: {
      dragging,
      handlers: { onDragEnter, onDragOver, onDragLeave, onDrop },
    },
    onPaste,
  };
}
