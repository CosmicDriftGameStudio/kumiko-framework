import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createDayCounts } from "./day-counts.ts";
import { GAME_SANCTIONS_FEATURE, gameSanctionEntity } from "./entity.ts";
import { createWriteGuard } from "./guard-writes.ts";
import { createRestrictions } from "./restrictions.ts";
import { gameSanctionDayTable } from "./table.ts";

export type GameSanctions<Counter extends string, Extra extends string = never> = ReturnType<
  typeof createDayCounts<Counter>
> &
  ReturnType<typeof createRestrictions<Extra>> & {
    readonly feature: FeatureDefinition;
    readonly restrictWrites: ReturnType<typeof createWriteGuard>["restrictWrites"];
  };

/**
 * Every function runs in the transaction of the calling handler. Mutes and bans are enforced on the
 * write handlers of the features passed through `restrictWrites`; booting fails without any.
 */
export function createGameSanctions<Counter extends string, Extra extends string = never>(options: {
  /** Per counter the highest value a day may reach without being marked. */
  readonly dailyLimits: Readonly<Record<Counter, number>>;
  /** Days of counters to keep besides today; older ones are deleted once a day. Default 90. */
  readonly keepDays?: number;
  /**
   * Levels of the game's own besides warning, mute and ban; they restrict nothing by themselves.
   * Keep a level listed once it was used.
   */
  readonly extraLevels?: readonly Extra[];
  /** Lets `impose` work without a reason, which is otherwise required. */
  readonly isReasonOptional?: boolean;
}): GameSanctions<Counter, Extra> {
  const dayCounts = createDayCounts(options);
  const restrictions = createRestrictions(options);
  const { restrictWrites, assertRestricted } = createWriteGuard(restrictions.restrictionOf);

  const feature = defineFeature(GAME_SANCTIONS_FEATURE, (r) => {
    r.describe(
      "Sanctions and unusual activity: warn, mute or ban a player, or set a level of the game's own, for a time or until lifted, with reason and author, and count per player and day what the game finds unusual, marking the days that go over a limit for the staff to look at. Mutes and bans are enforced on the write handlers of the game's features passed through `restrictWrites`, each handler listed as refused when muted, refused when banned or free; booting fails if none is. It has no handlers of its own; the game calls the functions of `createGameSanctions` from its own handlers and decides who may use them.",
    );
    r.uiHints({ displayLabel: "Game Sanctions", category: "operations", recommended: false });
    r.entity(gameSanctionEntity);
    r.bootCheck(({ features }) => assertRestricted(features));
    r.storeTable(gameSanctionDayTable, {
      reason: "read_side.game_sanction_days_direct_write",
    });
    r.job({
      name: "prune-days",
      trigger: { maintenance: true },
      perTenant: true,
      includeSystemTenant: true,
      concurrency: "skip",
      handler: async (_payload, ctx) => dayCounts.prune(ctx),
    });
  });

  return { ...dayCounts, ...restrictions, feature, restrictWrites };
}
