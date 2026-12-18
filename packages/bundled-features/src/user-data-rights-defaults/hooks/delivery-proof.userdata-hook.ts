import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { deliveryProofsTable, openProofContent } from "../../delivery/index.ts";
import { featureMounted } from "./feature-mounted.ts";

// A proof holds the text of a mail sent to the person. It has no event stream, so a direct DELETE is
// rebuild-safe. The log line of the attempt (type, time, result) stays: the owner decided to keep it.

export const deliveryProofExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const rows = await ctx.db.selectMany<Record<string, unknown>>(deliveryProofsTable, {
    recipientId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  if (rows.length === 0) return null;
  const exported = [];
  for (const row of rows) {
    // The hook has no master key: text sealed under the app key (apps without a subject KMS) is
    // reported as omitted, never as plain text.
    const content =
      typeof row["content"] === "string"
        ? await openProofContent(row["content"], { tenantId: ctx.tenantId }, undefined)
        : null;
    exported.push({
      notificationType: row["notificationType"] ?? null,
      createdAt: String(row["createdAt"] ?? ""),
      keepUntil: String(row["keepUntil"] ?? ""),
      ...(content === null
        ? { contentOmitted: true }
        : {
            subject: content.subject,
            text: content.text ?? null,
            // A mail without a text part is proven by its html.
            ...(content.text === undefined && content.html !== undefined && { html: content.html }),
          }),
    });
  }
  return { entity: "delivery-proof", rows: exported };
};

export const deliveryProofDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  await ctx.db.deleteMany(deliveryProofsTable, {
    recipientId: ctx.userId,
    tenantId: ctx.tenantId,
  });
};
