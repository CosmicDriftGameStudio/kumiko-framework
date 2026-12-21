import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { deliveryQuietHoursEntity, deliveryQuietHoursTable } from "../../delivery/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { featureMounted } from "./feature-mounted.ts";

const executor = createEventStoreExecutor(deliveryQuietHoursTable, deliveryQuietHoursEntity, {
  entityName: "delivery-quiet-hours",
});

export const deliveryQuietHoursExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const rows = await ctx.db
    .global(deliveryQuietHoursTable)
    .selectMany<{ startTime: string; endTime: string }>({ userId: ctx.userId });
  if (rows.length === 0) return null;
  return {
    entity: "delivery-quiet-hours",
    rows: rows.map((row) => ({ from: row.startTime, to: row.endTime })),
  };
};

export const deliveryQuietHoursDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  const rows = await ctx.db
    .global(deliveryQuietHoursTable)
    .selectMany<{ id: string }>({ userId: ctx.userId });
  const systemUser = createSystemUser(SYSTEM_TENANT_ID);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await executor.forget({ id: row.id }, systemUser, ctx.db),
      "delivery-quiet-hours",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
