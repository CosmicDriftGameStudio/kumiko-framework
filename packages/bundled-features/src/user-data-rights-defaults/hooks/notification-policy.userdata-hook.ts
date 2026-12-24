import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import type { UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { notificationPoliciesTable, notificationPolicyEntity } from "../../delivery/index.ts";
import { clearUserReferenceDeleteHook } from "./clear-user-reference-delete-hook.ts";
import { featureMounted } from "./feature-mounted.ts";

// The team default outlives the person who set it: erasure removes only the name, and a rebuild
// replays that update, so it goes through the executor.
const crud = createEventStoreExecutor(notificationPoliciesTable, notificationPolicyEntity, {
  entityName: "notification-policy",
});

export const notificationPolicyExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const rows = await ctx.db.selectMany<Record<string, unknown>>(notificationPoliciesTable, {
    tenantId: ctx.tenantId,
    setByUserId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "notification-policy",
    rows: rows.map((r) => ({
      category: r["category"],
      channel: r["channel"],
      mode: r["mode"],
      locked: r["locked"],
    })),
  };
};

export const notificationPolicyDeleteHook = clearUserReferenceDeleteHook({
  featureName: "delivery",
  entityName: "notification-policy",
  table: notificationPoliciesTable,
  executor: crud,
  userField: "setByUserId",
});
