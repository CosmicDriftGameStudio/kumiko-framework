import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { decryptStoredText, inAppMessagesTable } from "../../channel-in-app/index.ts";
import { featureMounted } from "./feature-mounted.ts";
import { hardDeleteOwnRowsDeleteHook } from "./hard-delete-own-rows-hook.ts";

// userData-Hooks for channel-in-app's in_app_messages. Plain SQL table (no
// r.entity, no event stream — see channel-in-app/tables.ts), written by
// direct INSERT in the channel adapter, so a direct DELETE is rebuild-safe.
// Messages are addressed TO the user (title/body can quote personal content);
// both strategies hard-delete.
//
// title/body/data are encrypted under the user's key (channel-in-app/message-pii.ts).
//
// This table has no entity fields, so the V3 pii-annotation boot guard cannot
// see it — coverage lives solely in these hooks.

export const inAppMessageExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "channel-in-app")) return null;
  const rows = await ctx.db.selectMany(inAppMessagesTable, {
    userId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "in-app-message",
    rows: await Promise.all(
      rows.map(async (r) => ({
        notificationType: r["notificationType"] ?? null,
        title: await decryptStoredText("title", r["title"]),
        body: await decryptStoredText("body", r["body"]),
        isRead: r["isRead"] ?? false,
        createdAt: String(r["createdAt"] ?? ""),
      })),
    ),
  };
};

export const inAppMessageDeleteHook: UserDataDeleteHook = hardDeleteOwnRowsDeleteHook({
  featureName: "channel-in-app",
  table: inAppMessagesTable,
});
