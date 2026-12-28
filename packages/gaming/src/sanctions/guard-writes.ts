import type {
  FeatureDefinition,
  HandlerContext,
  WriteEvent,
  WriteHandlerDef,
  WriteHandlerFn,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { GAME_SANCTIONS_FEATURE, GameSanctionLevels } from "./entity.ts";
import type { Restriction, SanctionContext } from "./restrictions.ts";

export const RestrictedReasons = { muted: "player_muted", banned: "player_banned" } as const;

/** Every write handler of the feature belongs to exactly one list, by its name in the feature. */
export type WriteRestrictions = {
  /** Refused to muted and to banned players: whatever others get to see. */
  readonly refusedWhenMuted: readonly (string | ConditionalWrite)[];
  /** Refused to banned players only: playing. */
  readonly refusedWhenBanned: readonly (string | ConditionalWrite)[];
  /** Never refused, such as account handling and what the staff calls. */
  readonly free: readonly string[];
  /**
   * Answers a refused call with this data as a success instead of the error, for shipped apps that
   * do not know the error. The handler does not run either way.
   */
  readonly answerRefused?: (refused: RefusedWrite, ctx: HandlerContext, input: unknown) => unknown;
};

/** For a call that changes several things of which only some are restricted. */
export type ConditionalWrite = {
  readonly name: string;
  /** Gets the validated input; the call of a sanctioned player is refused only if this is true. */
  readonly when: (input: unknown, ctx: HandlerContext) => boolean | Promise<boolean>;
};

export type RefusedWrite = {
  /** `type`, `payload` and `user` of the refused call. */
  readonly event: WriteEvent;
  /** The sanction that refuses it; a ban wins over a mute. */
  readonly level: typeof GameSanctionLevels.mute | typeof GameSanctionLevels.ban;
  readonly restriction: Restriction;
};

type RestrictionList = "refusedWhenMuted" | "refusedWhenBanned" | "free";

type ListedWrite = { readonly list: RestrictionList; readonly when?: ConditionalWrite["when"] };

function listOfHandlers(
  feature: FeatureDefinition,
  restrictions: WriteRestrictions,
): ReadonlyMap<string, ListedWrite> {
  const lists = new Map<string, ListedWrite>();
  const problems: string[] = [];
  for (const list of ["refusedWhenMuted", "refusedWhenBanned", "free"] as const) {
    for (const entry of restrictions[list]) {
      const { name, when } = typeof entry === "string" ? { name: entry, when: undefined } : entry;
      if (!Object.hasOwn(feature.writeHandlers, name)) problems.push(`"${name}" does not exist`);
      if (lists.has(name)) problems.push(`"${name}" is listed twice`);
      lists.set(name, { list, when });
    }
  }
  for (const [name, definition] of Object.entries(feature.writeHandlers)) {
    const listed = lists.get(name);
    if (!listed) problems.push(`"${name}" is in no list`);
    // That phase runs before the handler, so before the sanction is looked at.
    else if (listed.list !== "free" && definition.beforeTransaction) {
      problems.push(
        `"${name}" has a beforeTransaction phase, which would still run for a sanctioned player: list it in free, or move that work into the handler`,
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `game sanctions: write handlers of feature "${feature.name}": ${problems.join(", ")}`,
    );
  }
  return lists;
}

function refusingLevelOf(list: RestrictionList, { isBanned, isMuted }: Restriction) {
  if (list !== "free" && isBanned) return GameSanctionLevels.ban;
  return list === "refusedWhenMuted" && isMuted ? GameSanctionLevels.mute : null;
}

function refusalError({ level, restriction }: RefusedWrite) {
  return level === GameSanctionLevels.ban
    ? new UnprocessableError(RestrictedReasons.banned, {
        details: { until: restriction.bannedUntil },
      })
    : new UnprocessableError(RestrictedReasons.muted, {
        details: { until: restriction.mutedUntil },
      });
}

export function createWriteGuard(
  restrictionOf: (ctx: SanctionContext, userId: string) => Promise<Restriction>,
) {
  const guarded = new WeakSet<WriteHandlerFn>();

  function guardedHandler(
    definition: WriteHandlerDef,
    { list, when }: ListedWrite,
    answerRefused: WriteRestrictions["answerRefused"],
  ): WriteHandlerDef {
    const handler: WriteHandlerFn = async (event, ctx) => {
      if (list !== "free") {
        const restriction = await restrictionOf(ctx, event.user.id);
        const level = refusingLevelOf(list, restriction);
        // Asked last: a condition may read stored state, which unsanctioned calls need not pay for.
        if (level !== null && ((await when?.(event.payload, ctx)) ?? true)) {
          const refused = { event, level, restriction };
          if (!answerRefused) return writeFailure(refusalError(refused));
          return { isSuccess: true, data: await answerRefused(refused, ctx, event.payload) };
        }
      }
      return definition.handler(event, ctx);
    };
    guarded.add(handler);
    return { ...definition, handler };
  }

  /** Mount the returned feature instead of the given one. */
  function restrictWrites(
    feature: FeatureDefinition,
    restrictions: WriteRestrictions,
  ): FeatureDefinition {
    const lists = listOfHandlers(feature, restrictions);
    const writeHandlers = Object.fromEntries(
      Object.entries(feature.writeHandlers).map(([name, definition]) => [
        name,
        guardedHandler(
          definition,
          lists.get(name) ?? { list: "refusedWhenMuted" },
          restrictions.answerRefused,
        ),
      ]),
    );
    return { ...feature, writeHandlers };
  }

  // Catches the forgotten call itself, which no list can.
  function assertRestricted(features: readonly FeatureDefinition[]): void {
    const isGuarded = ({ handler }: WriteHandlerDef) => guarded.has(handler);
    const open = features
      .filter(({ requires }) => requires.includes(GAME_SANCTIONS_FEATURE))
      .filter(({ writeHandlers }) => !Object.values(writeHandlers).every(isGuarded))
      .map(({ name }) => name);
    if (open.length > 0) {
      throw new Error(
        `game sanctions: mount these features through restrictWrites: ${open.join(", ")}`,
      );
    }
    if (!features.some(({ writeHandlers }) => Object.values(writeHandlers).some(isGuarded))) {
      throw new Error(
        "game sanctions: no mounted feature went through restrictWrites, so a muted or banned player could still do everything",
      );
    }
  }

  return { restrictWrites, assertRestricted };
}
