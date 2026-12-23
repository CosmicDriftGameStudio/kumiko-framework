import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { systemTenantReadDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { MailAttachmentRef } from "../renderer-foundation/index.ts";

export type PreviewAttachment =
  | {
      readonly kind: "inline";
      readonly cid: string;
      readonly name: string;
      readonly sizeBytes: number;
    }
  | { readonly kind: "file"; readonly name: string; readonly sizeBytes: number }
  // Rendered when the mail is sent, so the preview knows the name but not the size.
  | {
      readonly kind: "rendered-pdf";
      readonly name: string;
      readonly templateSlug: string;
    };

const utf8Bytes = (value: string): number => new TextEncoder().encode(value).length;

export async function describeAttachments(
  ctx: HandlerContext,
  refs: readonly MailAttachmentRef[],
): Promise<{ readonly attachments: PreviewAttachment[]; readonly missing: string[] }> {
  const fileRefIds = refs.flatMap((ref) => (ref.kind === "rendered-pdf" ? [] : [ref.fileRefId]));
  type SizedFileRef = { id: string; size: number | bigint | string };
  const ownRows =
    fileRefIds.length === 0
      ? []
      : await selectMany<SizedFileRef>(ctx.db, fileRefsTable, { id: fileRefIds });
  // System template resources are invisible to a tenant session; read them through the narrow
  // system-tenant path, only for ids the own tenant does not hold.
  const ownIds = new Set(ownRows.map((row) => row.id));
  const systemIds = fileRefIds.filter((id) => !ownIds.has(id));
  const systemRows =
    systemIds.length === 0
      ? []
      : await selectMany<SizedFileRef>(systemTenantReadDb(ctx.db), fileRefsTable, {
          id: systemIds,
        });
  const rows = [...ownRows, ...systemRows];
  const sizeById = new Map(rows.map((row) => [row.id, Number(row.size)]));
  // An inline image is named by its content id because the stored file name is personal data and
  // may be ciphertext; a file attachment carries the name the admin gave it.
  const attachments = refs.map((ref) => previewAttachmentOf(ref, sizeById));
  // A fileRef without a row has no known size: it is reported, not counted as 0 bytes.
  const missing = refs.flatMap((ref, index) =>
    ref.kind !== "rendered-pdf" && !sizeById.has(ref.fileRefId)
      ? [attachments[index]?.name ?? ""]
      : [],
  );
  return { attachments, missing };
}

function previewAttachmentOf(
  ref: MailAttachmentRef,
  sizeById: ReadonlyMap<string, number>,
): PreviewAttachment {
  switch (ref.kind) {
    case "inline":
      return {
        kind: "inline",
        cid: ref.cid,
        name: ref.cid,
        sizeBytes: sizeById.get(ref.fileRefId) ?? 0,
      };
    case "file":
      return { kind: "file", name: ref.fileName, sizeBytes: sizeById.get(ref.fileRefId) ?? 0 };
    case "rendered-pdf":
      return { kind: "rendered-pdf", name: ref.fileName, templateSlug: ref.templateSlug };
  }
}

// Part headers and multipart boundary lines around one attachment in the MIME message.
export const MIME_PART_OVERHEAD_BYTES = 512;

// The provider cap applies to the encoded message: attachments travel base64-encoded.
export function encodedAttachmentBytes(rawBytes: number): number {
  return Math.ceil(rawBytes / 3) * 4 + MIME_PART_OVERHEAD_BYTES;
}

export function estimateMailBytes(args: {
  readonly html: string;
  readonly text: string;
  readonly attachments: readonly PreviewAttachment[];
}): number {
  const attachmentBytes = args.attachments.reduce(
    (sum, attachment) =>
      sum + (attachment.kind === "rendered-pdf" ? 0 : encodedAttachmentBytes(attachment.sizeBytes)),
    0,
  );
  return utf8Bytes(args.html) + utf8Bytes(args.text) + attachmentBytes;
}
