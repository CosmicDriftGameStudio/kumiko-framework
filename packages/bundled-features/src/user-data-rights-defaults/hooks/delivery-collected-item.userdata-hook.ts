import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { deliveryCollectedItemsTable } from "../../delivery/index.ts";
import { featureMounted } from "./feature-mounted.ts";

// Items waiting for the collected mail hold the sealed message of the person; they have no event
// stream, so a direct DELETE is rebuild-safe. The content stays sealed in the export.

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
    })),
  };
};

export const deliveryCollectedItemDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  await ctx.db.deleteMany(deliveryCollectedItemsTable, {
    recipientId: ctx.userId,
    tenantId: ctx.tenantId,
  });
};
