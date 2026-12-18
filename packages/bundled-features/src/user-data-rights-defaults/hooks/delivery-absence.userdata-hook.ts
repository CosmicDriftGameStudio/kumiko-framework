import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { deliveryAbsenceEntity, deliveryAbsencesTable } from "../../delivery/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { featureMounted } from "./feature-mounted.ts";
import { forgetOwnRowsDeleteHook } from "./forget-own-rows-delete-hook.ts";

const crud = createEventStoreExecutor(deliveryAbsencesTable, deliveryAbsenceEntity, {
  entityName: "delivery-absence",
});

export const deliveryAbsenceExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const own = await ctx.db.selectMany<Record<string, unknown>>(deliveryAbsencesTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  const asSubstitute = await ctx.db.selectMany<Record<string, unknown>>(deliveryAbsencesTable, {
    tenantId: ctx.tenantId,
    substituteUserId: ctx.userId,
  });
  const rows = [...own, ...asSubstitute];
  if (rows.length === 0) return null;
  return {
    entity: "delivery-absence",
    rows: rows.map((r) => ({
      startsOn: r["startsOn"],
      endsOn: r["endsOn"],
      role: r["userId"] === ctx.userId ? "absent" : "substitute",
      cancelledAt: r["cancelledAt"] === null ? null : String(r["cancelledAt"]),
    })),
  };
};

// Rows that name the person as absent or as substitute are forgotten. A row that only records who
// entered it keeps its days and loses the name, like the team default does.
const forgetOwnAbsences = forgetOwnRowsDeleteHook({
  featureName: "delivery",
  entityName: "delivery-absence",
  table: deliveryAbsencesTable,
  executor: crud,
  ownerFields: ["userId", "substituteUserId"],
});

export const deliveryAbsenceDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  await forgetOwnAbsences(ctx, strategy);
  const rows = await ctx.db.selectMany<{ readonly id: string; readonly version: number }>(
    deliveryAbsencesTable,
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
      "delivery-absence",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
