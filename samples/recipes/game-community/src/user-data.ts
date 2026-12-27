// A feature of its own, so that a game without `user-data-rights` does not have to mount it.

import {
  createSystemUser,
  defineFeature,
  EXT_USER_DATA,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { findPlayer, playerEntity, playerExecutor } from "./players.ts";

export const playerExportHook: UserDataExportHook = async (ctx) => {
  const player = await findPlayer(ctx, ctx.userId);
  if (!player) return null;
  const { name, streak } = player;
  return { entity: playerEntity.name, rows: [{ name, streak }] };
};

// Both strategies forget: name and streak are worth nothing without their player.
export const playerDeleteHook: UserDataDeleteHook = async (ctx) => {
  const player = await findPlayer(ctx, ctx.userId);
  if (!player) return;
  const forgotten = await playerExecutor.forget(
    { id: player.id },
    createSystemUser(ctx.tenantId),
    ctx.db,
  );
  if (!forgotten.isSuccess) throw reraiseAsKumikoError(forgotten.error);
};

export const communityUserDataFeature = defineFeature("community-user-data", (r) => {
  r.describe("Export and erasure of the `community-player` entity.");
  r.requires({ features: ["community", "user-data-rights"] });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "community-player",
    export: playerExportHook,
    delete: playerDeleteHook,
  });
});
