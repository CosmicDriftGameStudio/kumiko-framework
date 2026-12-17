import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { notificationPoliciesTable, notificationPolicyEntity } from "../../delivery/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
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

export const notificationPolicyDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted — its table doesn't exist, nothing to erase.
  if (!featureMounted(ctx, "delivery")) return;
  const rows = await ctx.db.selectMany<{ readonly id: string; readonly version: number }>(
    notificationPoliciesTable,
    { tenantId: ctx.tenantId, setByUserId: ctx.userId },
    { fields: ["id", "version"] },
  );
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await crud.update(
        { id: row.id, version: row.version, changes: { setByUserId: null } },
        systemUser,
        ctx.db,
      ),
      "notification-policy",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
