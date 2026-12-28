// Separate feature so that games without the user-data-rights pipeline don't pull it in.

import {
  createSystemUser,
  defineFeature,
  EXT_USER_DATA,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import {
  GAME_NEWS_ENTITY_NAME,
  GAME_NEWS_FEATURE,
  GAME_NEWS_READ_ENTITY_NAME,
  gameNewsExecutor,
  gameNewsReadExecutor,
  gameNewsReadTable,
  gameNewsTable,
} from "./entity.ts";

const readsOfUser = (ctx: Parameters<UserDataExportHook>[0]) =>
  ctx.db.selectMany(gameNewsReadTable, { tenantId: ctx.tenantId, userId: ctx.userId });

export const gameNewsReadExportHook: UserDataExportHook = async (ctx) => {
  const rows = await readsOfUser(ctx);
  if (rows.length === 0) return null;
  return { entity: GAME_NEWS_READ_ENTITY_NAME, rows };
};

export const gameNewsReadDeleteHook: UserDataDeleteHook = async (ctx) => {
  const systemUser = createSystemUser(ctx.tenantId);
  for (const row of await readsOfUser(ctx)) {
    const result = await gameNewsReadExecutor.forget({ id: String(row["id"]) }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

// An entry belongs to the game, not to who approved it: only the reference to that person goes.
const approvedByUser = (ctx: Parameters<UserDataExportHook>[0]) =>
  ctx.db.selectMany(gameNewsTable, { tenantId: ctx.tenantId, approvedBy: ctx.userId });

export const gameNewsApprovalExportHook: UserDataExportHook = async (ctx) => {
  const rows = await approvedByUser(ctx);
  if (rows.length === 0) return null;
  return {
    entity: GAME_NEWS_ENTITY_NAME,
    rows: rows.map((row) => ({ id: row["id"], approvedAt: String(row["approvedAt"]) })),
  };
};

export const gameNewsApprovalDeleteHook: UserDataDeleteHook = async (ctx) => {
  const systemUser = createSystemUser(ctx.tenantId);
  for (const row of await approvedByUser(ctx)) {
    const result = await gameNewsExecutor.update(
      { id: String(row["id"]), version: Number(row["version"]), changes: { approvedBy: null } },
      systemUser,
      ctx.db,
    );
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

export const gameNewsUserDataFeature = defineFeature("game-news-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for the `game-news-read` and `game-news-entry` entities: which news a player has read and which entries a person approved are part of the data export. Both `delete` and `anonymize` forget what was read and drop the approver's reference, the entries stay. Requires `game-news` and `user-data-rights`.",
  );
  r.requires({ features: [GAME_NEWS_FEATURE, "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_NEWS_READ_ENTITY_NAME,
    export: gameNewsReadExportHook,
    delete: gameNewsReadDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_NEWS_ENTITY_NAME,
    export: gameNewsApprovalExportHook,
    delete: gameNewsApprovalDeleteHook,
  });
});
