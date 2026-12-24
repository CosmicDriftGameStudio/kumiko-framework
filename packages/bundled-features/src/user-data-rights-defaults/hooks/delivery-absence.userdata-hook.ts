import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { deliveryAbsenceEntity, deliveryAbsencesTable } from "../../delivery/index.ts";
import { clearUserReferenceDeleteHook } from "./clear-user-reference-delete-hook.ts";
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

const clearAbsenceSetBy = clearUserReferenceDeleteHook({
  featureName: "delivery",
  entityName: "delivery-absence",
  table: deliveryAbsencesTable,
  executor: crud,
  userField: "setByUserId",
});

export const deliveryAbsenceDeleteHook: UserDataDeleteHook = async (ctx, strategy) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  await forgetOwnAbsences(ctx, strategy);
  await clearAbsenceSetBy(ctx, strategy);
};
