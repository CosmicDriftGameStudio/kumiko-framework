import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { deliveryCollectedItemsTable } from "../../delivery/index.ts";
import { endWaitingAttemptsAsRecipientDeleted } from "./delivery-attempt.userdata-hook.ts";
import { featureMounted } from "./feature-mounted.ts";

// Items waiting for the collected mail hold the sealed message of the person; they have no event
// stream, so a direct DELETE is rebuild-safe. The sealed content is left out of the export: opening
// it needs the app's key, which the export context does not carry.

export const deliveryCollectedItemExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const rows = await ctx.db.selectMany(deliveryCollectedItemsTable, {
    recipientId: ctx.userId,
    tenantId: ctx.tenantId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "delivery-collected-item",
    rows: rows.map((r) => ({
      notificationType: r["notificationType"] ?? null,
      queuedAt: String(r["queuedAt"] ?? ""),
      contentOmitted: true,
    })),
  };
};

export const deliveryCollectedItemDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  const items = await ctx.db.selectMany<{ id: string; deliveryAttemptId: string }>(
    deliveryCollectedItemsTable,
    { recipientId: ctx.userId, tenantId: ctx.tenantId },
  );
  // skip: nothing waits for this person.
  if (items.length === 0) return;
  // Their log rows would otherwise say "waiting" for good.
  await endWaitingAttemptsAsRecipientDeleted(
    ctx,
    items.map((item) => item.deliveryAttemptId),
  );
  // Only what was ended above: an item a running send job adds meanwhile is ended by the collection
  // job, which finds the person deleted.
  await ctx.db.deleteMany(deliveryCollectedItemsTable, {
    tenantId: ctx.tenantId,
    id: items.map((item) => item.id),
  });
};
