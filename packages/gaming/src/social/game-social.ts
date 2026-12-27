import { entityEventName } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type FeatureDefinition,
  type JobContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type * as z from "zod";
import { MAX_PAGE_SIZE } from "../paging.ts";
import { createBlocks } from "./blocks.ts";
import type { IsPlayer, Limit } from "./context.ts";
import {
  GAME_REPORT_ENTITY_NAME,
  GAME_SOCIAL_FEATURE,
  gameReportEntity,
  MAX_DECISION_REASON_LENGTH,
  MAX_REPORT_MARK_LENGTH,
} from "./entity.ts";
import { createFriends } from "./friends.ts";
import {
  createReports,
  type DecideAllRequest,
  type DecideOutcome,
  type DecideRequest,
  type Report,
} from "./reports.ts";
import { gameBlockTable, gameFriendshipTable } from "./table.ts";

export type GameSocialWithoutReports = ReturnType<typeof createFriends> &
  ReturnType<typeof createBlocks> & { readonly feature: FeatureDefinition };

export type GameSocial<
  Reason extends string,
  DecisionReason extends string = never,
  Extra = never,
  Mark extends string = never,
> = GameSocialWithoutReports &
  ReturnType<typeof createReports<Reason, DecisionReason, Extra, Mark>>;

export type GameSocialOptions = {
  /** A request, block or report about an id this refuses answers `unavailable`. */
  readonly isPlayer: IsPlayer;
  /** Default 100. */
  readonly maxFriends?: Limit;
  /** Open requests a player may have sent, and may have received. Default 100. */
  readonly maxOpenRequests?: Limit;
  /** Default 1000. */
  readonly maxBlocks?: Limit;
  /** A block only hides a friendship, and unblocking brings it back. Default false: it ends it. */
  readonly keepFriendshipOnBlock?: boolean;
};

type Reports<Extra, Mark extends string> = ReturnType<
  typeof createReports<string, string, Extra, Mark>
>;

/** What follow-up work does with reports; handed in so the handler need not import the block. */
export type ReportFiledTools<Extra = never, Mark extends string = never> = Pick<
  Reports<Extra, Mark>,
  | "reportById"
  | "listReports"
  | "listReportedPlayers"
  | "reportCount"
  | "reportedPlayerCount"
  | "setReportMark"
  | "setReportExtra"
> & {
  /** Decides as the system user; a job has no signed-in one. */
  readonly decide: (
    ctx: JobContext,
    reportId: string,
    request: DecideRequest,
  ) => Promise<DecideOutcome>;
  /** Like `decide`, for the open reports about a player. */
  readonly decideAllAbout: (
    ctx: JobContext,
    userId: string,
    request: DecideAllRequest,
  ) => Promise<number>;
};

export type ReportFiledHandler<Extra = never, Mark extends string = never> = (
  report: Report<Extra, Mark>,
  reports: ReportFiledTools<Extra, Mark>,
  ctx: JobContext,
) => Promise<void>;

export type GameReportOptions<
  Reason extends string,
  DecisionReason extends string = never,
  Extra = never,
  Mark extends string = never,
> = {
  readonly reportReasons: readonly Reason[];
  /** The grounds the staff may give for a decision, shown to the reporter. */
  readonly decisionReasons?: readonly DecisionReason[];
  /**
   * The game's own data on a report, set once with `setReportExtra`. The reported player gets it in
   * his data export once the report is decided, unless the game turns `exportReportExtra` off.
   */
  readonly reportExtra?: z.ZodType<Extra>;
  /** Per reporter and UTC day, at most 200. Default 20. */
  readonly maxReportsPerDay?: Limit;
  /**
   * A fixed choice the staff list and the counts filter by, for example the result of an automatic
   * pre-check. Lowercase words joined by "-", never free text or anything about a person.
   */
  readonly reportMarks?: readonly Mark[];
  /**
   * Runs as a job after a player filed a report; never for an imported one. Use it instead of
   * subscribing to the report entity's events.
   */
  readonly onReportFiled?: ReportFiledHandler<Extra, Mark>;
  /** Days a decided report is kept. Default 183. */
  readonly keepDecidedDays?: Limit;
  /** After a dismissed report, the same reporter cannot report that player again. Default off. */
  readonly rejectedReportCooldownHours?: number;
};

function assertLimits(limits: Record<string, Limit | undefined>): void {
  for (const [name, limit] of Object.entries(limits)) {
    if (limit === undefined || limit === "unlimited") continue;
    if (!(Number.isSafeInteger(limit) && limit >= 1)) {
      throw new InternalError({ message: `game social: ${name} must be at least 1` });
    }
  }
}

function reportFiledToolsOf<Extra, Mark extends string>(
  reports: Reports<Extra, Mark>,
): ReportFiledTools<Extra, Mark> {
  const asSystem = ({ db, tz, systemUser }: JobContext) => ({ db, tz, user: systemUser });
  return {
    ...reports,
    decide: (ctx, reportId, request) => reports.decide(asSystem(ctx), reportId, request),
    decideAllAbout: (ctx, userId, request) =>
      reports.decideAllAbout(asSystem(ctx), userId, request),
  };
}

const MARK_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function reportsOf<
  Reason extends string,
  DecisionReason extends string,
  Extra,
  Mark extends string,
>(isPlayer: IsPlayer, options: GameReportOptions<Reason, DecisionReason, Extra, Mark>) {
  const {
    reportReasons,
    decisionReasons = [],
    reportExtra,
    reportMarks = [],
    maxReportsPerDay = 20,
    keepDecidedDays = 183,
    rejectedReportCooldownHours,
  } = options;
  assertLimits({ maxReportsPerDay, keepDecidedDays, rejectedReportCooldownHours });
  if (maxReportsPerDay !== "unlimited" && maxReportsPerDay > MAX_PAGE_SIZE) {
    throw new InternalError({
      message: `game social: maxReportsPerDay must be at most ${MAX_PAGE_SIZE} or "unlimited"`,
    });
  }
  // The cooldown reads decided reports, which the clean-up forgets.
  if (
    keepDecidedDays !== "unlimited" &&
    (rejectedReportCooldownHours ?? 0) > keepDecidedDays * 24
  ) {
    throw new InternalError({
      message: "game social: rejectedReportCooldownHours must not exceed keepDecidedDays",
    });
  }
  if (reportReasons.length === 0) {
    throw new InternalError({ message: "game social: reportReasons must not be empty" });
  }
  if (decisionReasons.some((one) => one.length > MAX_DECISION_REASON_LENGTH)) {
    throw new InternalError({
      message: `game social: a decision reason has at most ${MAX_DECISION_REASON_LENGTH} characters`,
    });
  }
  if (
    reportMarks.some((mark) => mark.length > MAX_REPORT_MARK_LENGTH || !MARK_PATTERN.test(mark))
  ) {
    throw new InternalError({
      message: `game social: a report mark is lowercase words joined by "-", at most ${MAX_REPORT_MARK_LENGTH} characters`,
    });
  }
  return createReports({
    isPlayer,
    marks: reportMarks,
    reasons: reportReasons,
    decisionReasons,
    extraSchema: reportExtra,
    maxReportsPerDay,
    keepDecidedDays,
    cooldownHours: rejectedReportCooldownHours,
  });
}

/**
 * Every function runs in the transaction of the calling handler. There are no handlers and no
 * roles here: who may call what, above all who may decide on reports, is the game's decision.
 * Without `reportReasons` there are no reports, no report table and no clean-up job.
 */
export function createGameSocial<
  const Reason extends string,
  const DecisionReason extends string = never,
  Extra = never,
  const Mark extends string = never,
>(
  options: GameSocialOptions & GameReportOptions<Reason, DecisionReason, Extra, Mark>,
): GameSocial<Reason, DecisionReason, Extra, Mark>;
export function createGameSocial(
  options: GameSocialOptions & { readonly reportReasons?: never },
): GameSocialWithoutReports;
export function createGameSocial(
  options: GameSocialOptions & Partial<GameReportOptions<string, string, unknown, string>>,
): GameSocialWithoutReports {
  const {
    isPlayer,
    reportReasons,
    maxFriends = 100,
    maxOpenRequests = 100,
    maxBlocks = 1000,
    keepFriendshipOnBlock = false,
  } = options;
  assertLimits({ maxFriends, maxOpenRequests, maxBlocks });

  const friends = createFriends({ isPlayer, maxFriends, maxOpenRequests });
  const blocks = createBlocks({ isPlayer, maxBlocks, keepFriendshipOnBlock });
  const reports = reportReasons && reportsOf(isPlayer, { ...options, reportReasons });

  const feature = defineFeature(GAME_SOCIAL_FEATURE, (r) => {
    r.describe(
      "Friends, blocking and reporting between players: friend requests that are accepted, declined or withdrawn, blocks that hide or end a friendship and stay invisible to the blocked player, and, if the game configures report reasons, reports that the staff decide on. It has no handlers of its own; the game calls the functions of `createGameSocial` from its own handlers and decides who may use them.",
    );
    r.uiHints({ displayLabel: "Game Social", category: "operations", recommended: false });
    r.storeTable(gameFriendshipTable, { reason: "read_side.game_friendships_direct_write" });
    r.storeTable(gameBlockTable, { reason: "read_side.game_blocks_direct_write" });
    if (!reports) return;
    r.entity(gameReportEntity);
    const { onReportFiled, keepDecidedDays } = options;
    if (onReportFiled) {
      r.job({
        name: "report-filed",
        trigger: { on: entityEventName(GAME_REPORT_ENTITY_NAME, "created") },
        concurrency: "sequential",
        handler: async (_payload, ctx) => {
          const id = ctx.triggerEvent?.aggregateId;
          const report = id === undefined ? null : await reports.reportById(ctx, id);
          if (report && !report.imported)
            await onReportFiled(report, reportFiledToolsOf(reports), ctx);
        },
      });
    }
    if (keepDecidedDays === "unlimited") return;
    r.job({
      name: "prune-reports",
      trigger: { maintenance: true },
      perTenant: true,
      includeSystemTenant: true,
      concurrency: "skip",
      // Forgetting a report is irreversible and no handler with a risk level starts this job.
      irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
      handler: async (_payload, ctx) => reports.prune(ctx),
    });
  });

  return { ...friends, ...blocks, ...reports, feature };
}
