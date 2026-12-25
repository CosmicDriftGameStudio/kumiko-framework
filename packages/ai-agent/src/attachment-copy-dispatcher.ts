// Approve-time wrapper around the tool dispatcher: a file field that holds an attachment label
// gets a fresh unattached fileRef copy of that attachment before the real write runs.

import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { HandlerContext, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type AttachmentCopyCtx,
  type CopiedAttachment,
  copyAttachmentToUnattachedFileRef,
  discardCopiedAttachment,
} from "./attachment-store.ts";
import { isAttachmentLabel } from "./attachments.ts";
import type { ToolFileField, ToolFileFieldsByQn } from "./tool-file-fields.ts";
import { AGENT_REASONS } from "./types.ts";

type CopyScope = Omit<AttachmentCopyCtx, "user">;

async function replaceLabelsInPayload(
  args: {
    readonly scope: CopyScope;
    readonly user: AttachmentCopyCtx["user"];
    readonly conversationId: string;
    readonly attachmentIdByLabel: ReadonlyMap<string, string>;
    readonly fields: readonly ToolFileField[];
    readonly payload: Readonly<Record<string, unknown>>;
  },
  copies: CopiedAttachment[],
): Promise<WriteResult<Record<string, unknown>>> {
  const replaced: Record<string, unknown> = { ...args.payload };

  async function copyLabel(
    field: ToolFileField,
    label: string,
  ): Promise<WriteResult<CopiedAttachment>> {
    const attachmentId = args.attachmentIdByLabel.get(label);
    if (attachmentId === undefined) {
      return failUnprocessable(AGENT_REASONS.attachmentNotFound, { label });
    }
    const copied = await copyAttachmentToUnattachedFileRef(
      { ...args.scope, user: args.user },
      {
        conversationId: args.conversationId,
        attachmentId,
        target: {
          ...(field.accept !== undefined && { accept: field.accept }),
          ...(field.maxSize !== undefined && { maxSize: field.maxSize }),
        },
      },
    );
    if (copied.isSuccess) copies.push(copied.data);
    return copied;
  }

  for (const field of args.fields) {
    const value = args.payload[field.name];
    if (field.labelsOnly) {
      const offending = [value].flat().find((item) => item != null && !isAttachmentLabel(item));
      if (offending !== undefined) {
        return failUnprocessable(AGENT_REASONS.attachmentNotFound, { label: String(offending) });
      }
    }
    if (isAttachmentLabel(value)) {
      const copied = await copyLabel(field, value);
      if (!copied.isSuccess) return copied;
      replaced[field.name] = copied.data.fileRefId;
    } else if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (const item of value) {
        if (!isAttachmentLabel(item)) {
          items.push(item);
          continue;
        }
        const copied = await copyLabel(field, item);
        if (!copied.isSuccess) return copied;
        items.push(copied.data.fileRefId);
      }
      replaced[field.name] = items;
    }
  }
  return { isSuccess: true, data: replaced };
}

/** Copies are made inside the approve request, so they exist only for calls the user approved.
 *  A failed or throwing inner write discards them again; a write that succeeds keeps them, bound
 *  by the handler to its own record. */
export function createAttachmentCopyingDispatcher(
  inner: ToolDispatcher,
  args: {
    readonly scope: CopyScope;
    readonly conversationId: string;
    readonly attachmentIdByLabel: ReadonlyMap<string, string>;
    readonly fieldsByQn: ToolFileFieldsByQn;
    readonly log?: HandlerContext["obs"]["log"];
  },
): ToolDispatcher {
  if (args.fieldsByQn.size === 0) return inner;
  return {
    query: (type, payload, user) => inner.query(type, payload, user),
    write: async (type, payload, user, requestId) => {
      const fields = args.fieldsByQn.get(type);
      if (!fields || !isPlainObject(payload)) return inner.write(type, payload, user, requestId);

      const copies: CopiedAttachment[] = [];
      const discardCopies = async () => {
        for (const copy of copies) {
          try {
            await discardCopiedAttachment({ ...args.scope, user }, copy);
          } catch (error) {
            args.log?.warn("[ai-agent] failed to discard an attachment copy", {
              fileRefId: copy.fileRefId,
              error: error instanceof Error ? error.name : "unknown",
            });
          }
        }
      };

      let result: WriteResult;
      try {
        const replaced = await replaceLabelsInPayload({ ...args, user, fields, payload }, copies);
        result = replaced.isSuccess
          ? await inner.write(type, replaced.data, user, requestId)
          : replaced;
      } catch (error) {
        // The thrown error wins: the copy is already committed, so a failing row delete must not
        // mask it; the bytes are deleted first.
        await discardCopies().catch(() => undefined);
        throw error;
      }
      if (!result.isSuccess) await discardCopies();
      return result;
    },
  };
}
