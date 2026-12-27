// Separate feature so that games without the user-data-rights pipeline don't pull it in.

import {
  createEventStoreExecutor,
  entityTableFromRegistry,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  EXT_USER_DATA,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  GAME_GRANT_ENTITY_NAME,
  GAME_GRANTS_FEATURE,
  GAME_RECEIPT_ENTITY_NAME,
  gameGrantEntity,
  gameReceiptEntity,
} from "./entity.ts";
import { purchaseRecordOf } from "./purchases.ts";
import { detachReceipt, parseReceipt, purchaseIdsIn, readableSourcesOf } from "./receipts.ts";

function grantTableOf(ctx: Parameters<UserDataExportHook>[0]) {
  return entityTableFromRegistry(ctx.registry, GAME_GRANT_ENTITY_NAME, gameGrantEntity);
}

function grantsOfUser(ctx: Parameters<UserDataExportHook>[0]) {
  return selectMany<{ id: string } & Record<string, unknown>>(ctx.db, grantTableOf(ctx), {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
}

export const gameGrantExportHook: UserDataExportHook = async (ctx) => {
  const rows = await grantsOfUser(ctx);
  if (rows.length === 0) return null;
  const purchaseIds = purchaseIdsIn(rows.map((row) => String(row["source"])));
  const readable = readableSourcesOf(
    purchaseIds.length === 0
      ? []
      : await selectMany(ctx.db, receiptTableOf(ctx), {
          tenantId: ctx.tenantId,
          purchaseId: purchaseIds,
        }),
  );
  return {
    entity: GAME_GRANT_ENTITY_NAME,
    rows: rows.map((row) => ({ ...row, source: readable(String(row["source"])) })),
  };
};

// Both strategies forget: a grant is worth nothing without its player.
export const gameGrantDeleteHook: UserDataDeleteHook = async (ctx) => {
  const executor = createEventStoreExecutor(grantTableOf(ctx), gameGrantEntity, {
    entityName: GAME_GRANT_ENTITY_NAME,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  for (const row of await grantsOfUser(ctx)) {
    const result = await executor.forget({ id: row.id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

function receiptTableOf(ctx: Parameters<UserDataExportHook>[0]) {
  return entityTableFromRegistry(ctx.registry, GAME_RECEIPT_ENTITY_NAME, gameReceiptEntity);
}

function receiptsOfUser(ctx: Parameters<UserDataExportHook>[0]) {
  return selectMany<{ id: string } & Record<string, unknown>>(ctx.db, receiptTableOf(ctx), {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
}

export const gameReceiptExportHook: UserDataExportHook = async (ctx) => {
  const rows = await receiptsOfUser(ctx);
  if (rows.length === 0) return null;
  return {
    entity: GAME_RECEIPT_ENTITY_NAME,
    rows: rows.map((row) => purchaseRecordOf(parseReceipt(row))),
  };
};

// Both strategies keep the receipt without its player: forgotten, it would pay out again.
export const gameReceiptDeleteHook: UserDataDeleteHook = async (ctx) => {
  const executor = createEventStoreExecutor(receiptTableOf(ctx), gameReceiptEntity, {
    entityName: GAME_RECEIPT_ENTITY_NAME,
  });
  const systemUser = createSystemUser(ctx.tenantId);
  for (const row of await receiptsOfUser(ctx)) {
    await detachReceipt(executor, row, systemUser, ctx.db);
  }
};

export const gameGrantsUserDataFeature = defineFeature("game-grants-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for the `game-grant` and `game-grant-receipt` entities: a player's grants and receipts are part of the data export; both `delete` and `anonymize` forget the grants and take the player off the receipts. Requires `game-grants` and `user-data-rights`.",
  );
  r.requires({ features: [GAME_GRANTS_FEATURE, "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_GRANT_ENTITY_NAME,
    export: gameGrantExportHook,
    delete: gameGrantDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_RECEIPT_ENTITY_NAME,
    export: gameReceiptExportHook,
    delete: gameReceiptDeleteHook,
  });
});
