import {
  createEntity,
  createEntityExecutor,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";

export const GAME_SANCTIONS_FEATURE = "game-sanctions";
export const GAME_SANCTION_ENTITY_NAME = "game-sanction";

export const GameSanctionLevels = { warning: "warning", mute: "mute", ban: "ban" } as const;
export type GameSanctionLevel = (typeof GameSanctionLevels)[keyof typeof GameSanctionLevels];

export const MAX_SANCTION_REASON_LENGTH = 500;
export const MAX_SANCTION_LEVEL_LENGTH = 64;

// Stored as the end of a restriction without one (9999-12-31T00:00:00Z): list filters have no OR,
// so "still in force" must be the single comparison "ends later than now".
export const NO_END_MS = 253_402_214_400_000;

export const gameSanctionEntity = createEntity({
  name: GAME_SANCTION_ENTITY_NAME,
  description:
    "A warning, a restriction (mute, ban) or a kind of the game's own the staff put on a player: who imposed it, when, why, until when and who lifted it. Lifted and expired ones stay as the player's history.",
  fields: {
    userId: createTextField({ required: true, personal: "ref" }),
    // Text, not a select: a game adds levels of its own, checked in `impose`.
    level: createTextField({
      required: true,
      maxLength: MAX_SANCTION_LEVEL_LENGTH,
      personal: false,
      reason: "is_business_data",
    }),
    reason: createTextField({
      maxLength: MAX_SANCTION_REASON_LENGTH,
      personal: { of: "userId" },
      find: "none",
    }),
    imposedBy: createTextField({ required: true, personal: "ref" }),
    imposedAt: createTimestampField({ required: true }),
    until: createTimestampField({ required: true }),
    liftedAt: createTimestampField(),
    liftedBy: createTextField({ personal: "ref" }),
  },
  indexes: [
    { name: "game_sanction_user_idx", columns: ["tenantId", "userId"] },
    { name: "game_sanction_level_idx", columns: ["tenantId", "level", "liftedAt", "until"] },
  ],
});

export const { executor: gameSanctionExecutor } = createEntityExecutor(gameSanctionEntity);
