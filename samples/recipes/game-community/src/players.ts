import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createEntityExecutor,
  createJsonbField,
  createSystemUser,
  createTextField,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError } from "@cosmicdrift/kumiko-framework/errors";
import { createNameRules } from "@cosmicdrift/kumiko-gaming/player-names";
import {
  EMPTY_STREAK,
  type StreakState,
  streakStateSchema,
} from "@cosmicdrift/kumiko-gaming/streaks";
import * as z from "zod";

// The app creates the same rules, so both sides refuse the same names.
export const playerNames = createNameRules({ minLength: 3, maxLength: 24 });

export const playerEntity = createEntity({
  name: "community-player",
  description: "What other players see of an account, and its daily streak.",
  fields: {
    // Not the row id: the user account already owns the event stream of that id.
    userId: createTextField({ required: true, personal: "ref" }),
    name: createTextField({
      // Not `maxLength` of the rules: that counts characters, the field counts UTF-16 units.
      maxLength: playerNames.maxStoredLength,
      personal: { of: "userId" },
      find: "none",
    }),
    streak: createJsonbField({ personal: false, reason: "is_business_data" }),
  },
  indexes: [{ name: "community_player_unique", columns: ["tenantId", "userId"], unique: true }],
});

export const { executor: playerExecutor } = createEntityExecutor(playerEntity);

const playerSchema = z.object({
  id: z.uuid(),
  version: z.number(),
  name: z.string().nullish(),
  streak: streakStateSchema,
});

type PlayerContext = { readonly db: TenantDb };

export async function findPlayer(ctx: PlayerContext, userId: string) {
  const { rows } = await playerExecutor.list(
    { filters: [{ field: "userId", op: "eq", value: userId }], limit: 1 },
    createSystemUser(ctx.db.tenantId),
    ctx.db,
  );
  return rows[0] === undefined ? undefined : playerSchema.parse(rows[0]);
}

export async function savePlayer(
  ctx: PlayerContext & Pick<HandlerContext, "user">,
  changes: { readonly name?: string; readonly streak?: StreakState },
): Promise<void> {
  const userId = String(ctx.user.id);
  const player = await findPlayer(ctx, userId);
  const written = player
    ? await playerExecutor.update(
        { id: player.id, version: player.version, changes },
        ctx.user,
        ctx.db,
      )
    : await playerExecutor.create({ userId, streak: EMPTY_STREAK, ...changes }, ctx.user, ctx.db);
  if (!written.isSuccess) throw reraiseAsKumikoError(written.error);
}
