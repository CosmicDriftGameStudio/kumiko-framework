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
  GAME_SANCTION_ENTITY_NAME,
  GAME_SANCTIONS_FEATURE,
  gameSanctionExecutor,
} from "./entity.ts";
import { sanctionsOfPlayer } from "./restrictions.ts";
import { GAME_SANCTION_DAY_ENTITY_NAME, gameSanctionDayTable } from "./table.ts";

// Read through the executor, which decrypts the reason.
const sanctionsOfUser = (ctx: Parameters<UserDataExportHook>[0]) =>
  sanctionsOfPlayer(createSystemUser(ctx.tenantId), ctx.db, ctx.userId);

export const gameSanctionExportHook: UserDataExportHook = async (ctx) => {
  const sanctions = await sanctionsOfUser(ctx);
  if (sanctions.length === 0) return null;
  return {
    entity: GAME_SANCTION_ENTITY_NAME,
    // who imposed or lifted it is somebody else's data
    rows: sanctions.map(({ imposedBy: _imposedBy, liftedBy: _liftedBy, ...own }) => own),
  };
};

// Both strategies forget, the history included.
export const gameSanctionDeleteHook: UserDataDeleteHook = async (ctx) => {
  const systemUser = createSystemUser(ctx.tenantId);
  for (const { id } of await sanctionsOfUser(ctx)) {
    const result = await gameSanctionExecutor.forget({ id }, systemUser, ctx.db);
    if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  }
};

export const gameSanctionDayExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(gameSanctionDayTable, {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return { entity: GAME_SANCTION_DAY_ENTITY_NAME, rows };
};

export const gameSanctionDayDeleteHook: UserDataDeleteHook = async (ctx) => {
  await ctx.db.deleteMany(gameSanctionDayTable, { tenantId: ctx.tenantId, userId: ctx.userId });
};

export const gameSanctionsUserDataFeature = defineFeature("game-sanctions-user-data", (r) => {
  r.describe(
    "GDPR (Art. 20 export / Art. 17 erasure) coverage for the `game-sanction` entity and the daily counters: a player's restrictions and counters are part of the data export, and both `delete` and `anonymize` remove them. Requires `game-sanctions` and `user-data-rights`.",
  );
  r.requires({ features: [GAME_SANCTIONS_FEATURE, "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_SANCTION_ENTITY_NAME,
    export: gameSanctionExportHook,
    delete: gameSanctionDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: GAME_SANCTION_DAY_ENTITY_NAME,
    export: gameSanctionDayExportHook,
    delete: gameSanctionDayDeleteHook,
  });
});
