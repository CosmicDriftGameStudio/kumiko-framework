import { createEventStoreExecutor, createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  systemTenantReadDb,
  systemTenantWriteRunner,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  deliveryHoldEntity,
  deliveryHoldsTable,
  notificationAddressBlockEntity,
  notificationAddressBlocksTable,
} from "../../delivery/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { featureMounted } from "./feature-mounted.ts";

// Holds and address blocks outlive the operator who set or lifted them: erasure removes only the id.
const holdCrud = createEventStoreExecutor(deliveryHoldsTable, deliveryHoldEntity, {
  entityName: "delivery-hold",
});
const blockCrud = createEventStoreExecutor(
  notificationAddressBlocksTable,
  notificationAddressBlockEntity,
  { entityName: "notification-address-block" },
);

const HOLD_ERASE_REASON =
  "erasure removes an operator's id from the system tenant's delivery holds";
const HOLD_OPERATOR_FIELDS = ["setByUserId", "releasedByUserId"] as const;

type HoldRow = {
  readonly id: string;
  readonly version: number;
  readonly status: string;
  readonly setByUserId: string | null;
  readonly releasedByUserId: string | null;
};

export const deliveryHoldExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const db = systemTenantReadDb(ctx.db);
  const rows = new Map<string, HoldRow>();
  for (const field of HOLD_OPERATOR_FIELDS) {
    for (const row of await db.selectMany<HoldRow>(deliveryHoldsTable, { [field]: ctx.userId })) {
      rows.set(row.id, row);
    }
  }
  if (rows.size === 0) return null;
  return {
    entity: "delivery-hold",
    rows: [...rows.values()].map((row) => ({
      id: row.id,
      status: row.status,
      set: row.setByUserId === ctx.userId,
      released: row.releasedByUserId === ctx.userId,
    })),
  };
};

export const deliveryHoldDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  const readDb = systemTenantReadDb(ctx.db);
  const writeDb = createTenantDb({
    db: systemTenantWriteRunner(ctx.db, HOLD_ERASE_REASON),
    tenantId: SYSTEM_TENANT_ID,
    mode: "tenant",
  });
  const systemUser = createSystemUser(SYSTEM_TENANT_ID);
  const failures: string[] = [];
  for (const field of HOLD_OPERATOR_FIELDS) {
    // Read per field: the first update moves the version of a hold the same person set and released.
    const rows = await readDb.selectMany<HoldRow>(deliveryHoldsTable, { [field]: ctx.userId });
    for (const row of rows) {
      collectErasureFailure(
        await holdCrud.update(
          { id: row.id, version: row.version, changes: { [field]: null } },
          systemUser,
          writeDb,
        ),
        "delivery-hold",
        row.id,
        failures,
      );
    }
  }
  throwIfErasureFailed(failures);
};

export const addressBlockExportHook: UserDataExportHook = async (ctx) => {
  if (!featureMounted(ctx, "delivery")) return null;
  const rows = await ctx.db.selectMany<{ readonly id: string; readonly active: boolean }>(
    notificationAddressBlocksTable,
    { tenantId: ctx.tenantId, liftedBy: ctx.userId },
  );
  if (rows.length === 0) return null;
  return {
    entity: "notification-address-block",
    rows: rows.map((row) => ({ id: row.id, active: row.active })),
  };
};

export const addressBlockDeleteHook: UserDataDeleteHook = async (ctx) => {
  // skip: delivery not mounted, its table does not exist.
  if (!featureMounted(ctx, "delivery")) return;
  const rows = await ctx.db.selectMany<{ readonly id: string; readonly version: number }>(
    notificationAddressBlocksTable,
    { tenantId: ctx.tenantId, liftedBy: ctx.userId },
    { fields: ["id", "version"] },
  );
  const systemUser = createSystemUser(ctx.tenantId);
  const failures: string[] = [];
  for (const row of rows) {
    collectErasureFailure(
      await blockCrud.update(
        { id: row.id, version: row.version, changes: { liftedBy: null } },
        systemUser,
        ctx.db,
      ),
      "notification-address-block",
      row.id,
      failures,
    );
  }
  throwIfErasureFailed(failures);
};
