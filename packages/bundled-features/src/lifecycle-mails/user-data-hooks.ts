import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { LIFECYCLE_MAIL_STATE_ENTITY } from "./constants.ts";
import { lifecycleMailStepTable } from "./state-table.ts";

export const lifecycleMailStepExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(lifecycleMailStepTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return {
    entity: LIFECYCLE_MAIL_STATE_ENTITY,
    rows: rows.map((row) => ({
      stepId: row["stepId"],
      status: row["status"],
      at: row["at"],
    })),
  };
};

// Direct-write store without an event stream: a hard delete survives rebuilds.
export const lifecycleMailStepDeleteHook: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(lifecycleMailStepTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
};
