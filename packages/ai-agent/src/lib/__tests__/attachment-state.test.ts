// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type { AttachmentPolicy, AttachmentRef, AttachmentStatusEntry } from "../../attachments.ts";
import {
  ATTACHMENT_READING_TIMEOUT_MS,
  type AttachmentUploadState,
  acceptedExtensions,
  applyAttachmentStatus,
  attachmentIdsAwaitingRead,
  buildAttachUploadFields,
  completeAttachmentUpload,
  failAttachmentUpload,
  failedAttachmentReads,
  hasBlockingAttachmentReads,
  hasUploadsInFlight,
  isAttachmentReadingTimedOut,
  readingAttachmentReads,
  readyAttachmentIds,
  removeAttachmentUpload,
  replaceAttachmentUpload,
  startAttachmentUpload,
} from "../attachment-state.ts";

const POLICY: AttachmentPolicy = {
  enabled: true,
  types: [
    {
      extension: "pdf",
      mimeType: "application/pdf",
      maxBytes: 18 * 1024 * 1024,
      delivery: "native",
    },
    { extension: "png", mimeType: "image/png", maxBytes: 5 * 1024 * 1024, delivery: "native" },
    {
      extension: "docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      maxBytes: 18 * 1024 * 1024,
      delivery: "ingest",
    },
  ],
  maxAttachmentsPerConversation: 10,
  maxBytesPerConversation: 18 * 1024 * 1024,
};

const ATTACHMENT: AttachmentRef = {
  id: "attach-1",
  fileName: "contract.pdf",
  mimeType: "application/pdf",
  size: 1234,
};

const DOCX_ATTACHMENT: AttachmentRef = {
  id: "attach-2",
  fileName: "resume.docx",
  mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  size: 4321,
};

const NOW = 1_700_000_000_000;

describe("acceptedExtensions", () => {
  test("maps the policy's types to their bare extensions", () => {
    expect(acceptedExtensions(POLICY)).toEqual(["pdf", "png", "docx"]);
  });
});

describe("buildAttachUploadFields", () => {
  test("targets the ai-agent-attachment entity's file field, as a pending upload without entityId", () => {
    expect(buildAttachUploadFields()).toEqual({
      entityType: "ai-agent-attachment",
      fieldName: "file",
    });
  });
});

describe("attachment upload lifecycle", () => {
  test("starts in the uploading status", () => {
    const state = startAttachmentUpload("local-1", "contract.pdf");
    expect(state).toEqual({ localId: "local-1", fileName: "contract.pdf", status: "uploading" });
  });

  test("completeAttachmentUpload transitions to ready and attaches the resolved ref", () => {
    const state = startAttachmentUpload("local-1", "contract.pdf");
    const ready = completeAttachmentUpload(state, ATTACHMENT, POLICY, NOW);
    expect(ready.status).toBe("ready");
    expect(ready.attachment).toEqual(ATTACHMENT);
    expect(ready.readState).toBeUndefined();
  });

  test("completeAttachmentUpload gates a native attachment's Send: no readState at all", () => {
    const state = startAttachmentUpload("local-1", "contract.pdf");
    const ready = completeAttachmentUpload(state, ATTACHMENT, POLICY, NOW);
    expect(hasBlockingAttachmentReads([ready])).toBe(false);
  });

  test("hasUploadsInFlight is true only while an upload has not completed", () => {
    const uploading = startAttachmentUpload("local-1", "contract.pdf");
    const done = completeAttachmentUpload(uploading, ATTACHMENT, POLICY, NOW);
    expect(hasUploadsInFlight([uploading])).toBe(true);
    expect(hasUploadsInFlight([done])).toBe(false);
    expect(hasUploadsInFlight([])).toBe(false);
  });

  test("completeAttachmentUpload starts an ingest delivery in the reading state", () => {
    const state = startAttachmentUpload("local-1", "resume.docx");
    const ready = completeAttachmentUpload(state, DOCX_ATTACHMENT, POLICY, NOW);
    expect(ready.readState).toEqual({ state: "reading", since: NOW });
    expect(hasBlockingAttachmentReads([ready])).toBe(true);
  });

  test("completeAttachmentUpload without a matching policy row never gates Send", () => {
    const state = startAttachmentUpload("local-1", "mystery.bin");
    const unknown: AttachmentRef = {
      id: "attach-3",
      fileName: "mystery.bin",
      mimeType: "application/pdf",
      size: 1,
    };
    const ready = completeAttachmentUpload(state, unknown, null, NOW);
    expect(ready.readState).toBeUndefined();
  });

  test("failAttachmentUpload transitions to error and records the message", () => {
    const state = startAttachmentUpload("local-1", "contract.pdf");
    const failed = failAttachmentUpload(state, "attachment_too_large");
    expect(failed.status).toBe("error");
    expect(failed.error).toBe("attachment_too_large");
  });

  test("removeAttachmentUpload drops the matching localId only", () => {
    const kept = startAttachmentUpload("b", "y.pdf");
    const states: readonly AttachmentUploadState[] = [startAttachmentUpload("a", "x.pdf"), kept];
    expect(removeAttachmentUpload(states, "a")).toEqual([kept]);
  });

  test("replaceAttachmentUpload swaps the matching entry in place, preserving order", () => {
    const states: readonly AttachmentUploadState[] = [
      startAttachmentUpload("a", "x.pdf"),
      startAttachmentUpload("b", "y.pdf"),
    ];
    const ready = completeAttachmentUpload(
      states[1] as AttachmentUploadState,
      ATTACHMENT,
      POLICY,
      NOW,
    );
    const next = replaceAttachmentUpload(states, "b", ready);
    expect(next.map((state) => state.localId)).toEqual(["a", "b"]);
    expect(next[1]).toEqual(ready);
  });

  test("readyAttachmentIds returns only ready entries' attachment ids, in order", () => {
    const states: readonly AttachmentUploadState[] = [
      completeAttachmentUpload(startAttachmentUpload("a", "x.pdf"), ATTACHMENT, POLICY, NOW),
      startAttachmentUpload("b", "y.pdf"),
      failAttachmentUpload(startAttachmentUpload("c", "z.pdf"), "attachment_content_invalid"),
    ];
    expect(readyAttachmentIds(states)).toEqual(["attach-1"]);
  });
});

describe("document-ingest reading gate", () => {
  test("applyAttachmentStatus advances a reading ingest attachment to ready", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "ready" },
    ];
    const [next] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    expect(next?.readState).toEqual({ state: "ready", since: NOW });
    expect(hasBlockingAttachmentReads([next as AttachmentUploadState])).toBe(false);
  });

  test("applyAttachmentStatus surfaces a terminal ingest failure with its message", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "failed", error: "corrupt document" },
    ];
    const [next] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    if (next === undefined) throw new Error("expected one attachment state");
    expect(next.readState).toEqual({ state: "failed", since: NOW, error: "corrupt document" });
    expect(failedAttachmentReads([next])).toEqual([next]);
  });

  test("applyAttachmentStatus preserves the original since across repeated reading polls", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const stillReading: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "reading" },
    ];
    const [polledOnce] = applyAttachmentStatus([ready], stillReading, NOW + 5_000);
    const [polledTwice] = applyAttachmentStatus(
      [polledOnce as AttachmentUploadState],
      stillReading,
      NOW + 10_000,
    );
    expect(polledTwice?.readState?.since).toBe(NOW);
  });

  test("readyAttachmentIds drops a terminally failed ingest attachment so Send can't wedge on it", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "failed", error: "corrupt document" },
    ];
    const [failed] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    expect(readyAttachmentIds([failed as AttachmentUploadState])).toEqual([]);
  });

  test("readingAttachmentReads returns the full states still reading, not just their ids", () => {
    const reading = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const native = completeAttachmentUpload(
      startAttachmentUpload("b", "x.pdf"),
      ATTACHMENT,
      POLICY,
      NOW,
    );
    expect(readingAttachmentReads([reading, native])).toEqual([reading]);
  });

  test("attachmentIdsAwaitingRead lists only the still-reading ingest attachments", () => {
    const reading = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const native = completeAttachmentUpload(
      startAttachmentUpload("b", "x.pdf"),
      ATTACHMENT,
      POLICY,
      NOW,
    );
    expect(attachmentIdsAwaitingRead([reading, native])).toEqual([DOCX_ATTACHMENT.id]);
  });

  test("isAttachmentReadingTimedOut fires once the timeout window elapses, not before", () => {
    const reading = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    expect(isAttachmentReadingTimedOut(reading, NOW + ATTACHMENT_READING_TIMEOUT_MS - 1)).toBe(
      false,
    );
    expect(isAttachmentReadingTimedOut(reading, NOW + ATTACHMENT_READING_TIMEOUT_MS)).toBe(true);
  });

  test("hasBlockingAttachmentReads is false once every ingest attachment resolved", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "ready" },
    ];
    const [resolved] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    expect(hasBlockingAttachmentReads([resolved as AttachmentUploadState])).toBe(false);
  });

  test("hasBlockingAttachmentReads is true while still reading, whether or not the read has timed out", () => {
    const reading = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    expect(hasBlockingAttachmentReads([reading])).toBe(true);
    expect(isAttachmentReadingTimedOut(reading, NOW + ATTACHMENT_READING_TIMEOUT_MS)).toBe(true);
    // Blocking doesn't lift on its own once timed out — a dismiss (below) is
    // the only way out, the server would still 422 a not-ready id.
    expect(hasBlockingAttachmentReads([reading])).toBe(true);
  });

  test("hasBlockingAttachmentReads is true for a terminal ingest failure", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "failed", error: "corrupt document" },
    ];
    const [failed] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    expect(hasBlockingAttachmentReads([failed as AttachmentUploadState])).toBe(true);
  });

  test("removing a failed or timed-out attachment clears the block", () => {
    const ready = completeAttachmentUpload(
      startAttachmentUpload("a", "resume.docx"),
      DOCX_ATTACHMENT,
      POLICY,
      NOW,
    );
    const entries: readonly AttachmentStatusEntry[] = [
      { id: DOCX_ATTACHMENT.id, delivery: "ingest", state: "failed", error: "corrupt document" },
    ];
    const [failed] = applyAttachmentStatus([ready], entries, NOW + 5_000);
    const afterDismiss = removeAttachmentUpload([failed as AttachmentUploadState], "a");
    expect(afterDismiss).toEqual([]);
    expect(hasBlockingAttachmentReads(afterDismiss)).toBe(false);
  });
});
