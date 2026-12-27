import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import type { AggregateSpec } from "@cosmicdrift/kumiko-types/aggregate-types";
import * as z from "zod";
import {
  decodeCursor,
  encodeCursor,
  MAX_PAGE_SIZE,
  ownTenant,
  type PageRequest,
  pageSizeOf,
} from "../paging.ts";
import {
  type IsPlayer,
  idFromFormer,
  instantOf,
  instantSchema,
  isUuid,
  type Limit,
  lockPlayers,
  type SocialContext,
  type SocialReadContext,
} from "./context.ts";
import {
  type GameReportVerdict,
  GameReportVerdicts,
  gameReportExecutor,
  gameReportTable,
  MAX_REPORT_EVIDENCE_LENGTH,
  MAX_REPORT_EXTRA_LENGTH,
  MAX_REPORT_NOTE_LENGTH,
  MAX_REPORT_SUBJECT_LENGTH,
  OPEN_REPORT,
} from "./entity.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** What a report is about, for example a chat message or a name. */
export type ReportSubject = { readonly kind: string; readonly id: string };

export type ReportRequest<Reason extends string> = {
  readonly userId: string;
  readonly reason: Reason;
  readonly subject?: ReportSubject;
  /** Read it from your own store, never from the reporting client. Cut after 500 characters. */
  readonly evidence?: string;
};

export type ReportOutcome =
  | { readonly kind: "reported" | "already-reported" | "self" | "unavailable" }
  | {
      /** `cooldown`: a report by the same reporter about this player was dismissed a short while ago. */
      readonly kind: "daily-limit" | "cooldown";
      /** Epoch milliseconds: from then on the same report is accepted. */
      readonly retryAt: number;
    };

export type DecideRequest<DecisionReason extends string = string> = {
  readonly verdict: GameReportVerdict;
  /** One of `decisionReasons`; the reporter may see it. */
  readonly reason?: DecisionReason;
  /** Written by the staff; the reporter never sees it. */
  readonly note?: string;
};

export type DecideAllRequest<DecisionReason extends string = string> =
  DecideRequest<DecisionReason> & {
    /** Only these, as `Report.id`: a report filed since you read them stays open. */
    readonly reportIds?: readonly string[];
  };

export type DecideOutcome =
  /** Act on this `reportedId`, not on one sent along with the request. */
  | { readonly kind: "decided"; readonly reportedId: string }
  | { readonly kind: "not-found" }
  | { readonly kind: "already-decided" };

export type ImportReportRequest<
  Reason extends string,
  DecisionReason extends string = never,
  Extra = never,
  Mark extends string = never,
> = ReportRequest<Reason> & {
  /**
   * The report's id in the game's own store. The block derives its own id from it; importing it
   * again changes nothing, and every function that takes a report id takes this one too.
   */
  readonly formerId: string;
  readonly reporterId: string;
  /** Epoch milliseconds. */
  readonly reportedAt: number;
  readonly extra?: Extra;
  readonly mark?: Mark;
  /** Leave it out for a report that is still open. */
  readonly decision?: DecideRequest<DecisionReason> & {
    /** Epoch milliseconds. */
    readonly decidedAt: number;
    readonly decidedBy?: string;
  };
};

export type ImportReportOutcome =
  | "imported"
  | "already-there"
  /** It was imported before and has been forgotten since; nothing was written. */
  | "forgotten"
  | "self";

export type ReportFilter<Mark extends string = string> = {
  /** Open ones come oldest first, everything else newest first. */
  readonly outcome?: typeof OPEN_REPORT | "decided" | GameReportVerdict;
  readonly reportedId?: string;
  /** Null for the reports without a mark. */
  readonly mark?: Mark | null;
};

const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
const optionalInstant = z.unknown().transform((value) => {
  return value === null || value === undefined ? null : instantSchema.parse(value);
});

const reportSchema = z.object({
  id: z.string(),
  reporterId: z.string(),
  reportedId: z.string(),
  reason: z.string(),
  subjectKind: optionalText,
  subjectId: optionalText,
  // null also once the reported player's encryption key is erased
  evidence: optionalText,
  reportedAt: instantSchema,
  outcome: z.enum([OPEN_REPORT, ...Object.values(GameReportVerdicts)]),
  note: optionalText,
  decisionReason: optionalText,
  extra: optionalText.transform((text): unknown =>
    text === null ? null : parseJsonSafe<unknown>(text, null),
  ),
  decidedBy: optionalText,
  decidedAt: optionalInstant,
  mark: optionalText,
  imported: z
    .boolean()
    .nullish()
    .transform((value) => value ?? false),
});

/** A report as the staff sees it; times are epoch milliseconds. */
export type Report<Extra = unknown, Mark extends string = string> = Omit<
  z.infer<typeof reportSchema>,
  "extra" | "mark"
> & {
  readonly mark: Mark | null;
  /** The game's own data; null until set, or if it no longer fits `reportExtra`. */
  readonly extra: Extra | null;
};

export const toReport = (row: unknown): Report => reportSchema.parse(row);

export type ReportPage<Extra = unknown, Mark extends string = string> = {
  readonly reports: readonly Report<Extra, Mark>[];
  readonly nextCursor: string | null;
};

export type ReportedPlayer<Mark extends string = string> = {
  readonly reportedId: string;
  /** Reports about the player that fit the filter. */
  readonly reportCount: number;
  /** Epoch milliseconds: the oldest of them, with `outcome: "open"` since when the player waits. */
  readonly earliestReportedAt: number;
  /** Epoch milliseconds: the latest of them. */
  readonly latestReportedAt: number;
  /** Why those reports were filed, in the order of `reportReasons`. */
  readonly reasons: readonly { readonly reason: string; readonly reportCount: number }[];
  /** How many of them carry no mark yet. */
  readonly unmarkedCount: number;
  /** The marks those reports carry, in the order of `reportMarks`. */
  readonly marks: readonly Mark[];
};

export type ReportedPlayerPage<Mark extends string = string> = {
  readonly players: readonly ReportedPlayer<Mark>[];
  readonly nextCursor: string | null;
};

const playerCursorSchema = z.object({ after: z.string() });

/** All a reporter learns about his report: never the note, the extra data or who decided. */
export type OwnReport = Pick<
  Report,
  | "id"
  | "reportedId"
  | "reason"
  | "subjectKind"
  | "subjectId"
  | "reportedAt"
  | "decisionReason"
  | "decidedAt"
> & {
  /** Null while the report is open. */
  readonly verdict: GameReportVerdict | null;
};

export const toOwnReport = (report: Report): OwnReport => ({
  id: report.id,
  reportedId: report.reportedId,
  reason: report.reason,
  subjectKind: report.subjectKind,
  subjectId: report.subjectId,
  reportedAt: report.reportedAt,
  verdict: report.outcome === OPEN_REPORT ? null : report.outcome,
  decisionReason: report.decisionReason,
  decidedAt: report.decidedAt,
});

type Filters = NonNullable<Parameters<typeof gameReportExecutor.list>[0]["filters"]>;

// Cuts by UTF-16 units, which is what maxLength counts, without leaving half a surrogate pair.
export const cutEvidence = (text: string) =>
  text.slice(0, MAX_REPORT_EVIDENCE_LENGTH).replace(/[\uD800-\uDBFF]$/, "");

const systemOf = (ctx: SocialReadContext) => createSystemUser(ctx.db.tenantId);

export function createReports<
  Reason extends string,
  DecisionReason extends string = never,
  Extra = never,
  Mark extends string = never,
>(config: {
  readonly isPlayer: IsPlayer;
  readonly reasons: readonly Reason[];
  readonly decisionReasons: readonly DecisionReason[];
  readonly extraSchema: z.ZodType<Extra> | undefined;
  readonly marks: readonly Mark[];
  readonly maxReportsPerDay: Limit;
  readonly keepDecidedDays: Limit;
  readonly cooldownHours: number | undefined;
}) {
  const { isPlayer, extraSchema, maxReportsPerDay, keepDecidedDays, cooldownHours } = config;
  const reasons = new Set<string>(config.reasons);
  const decisionReasons = new Set<string>(config.decisionReasons);
  const isMark = (mark: string | null): mark is Mark =>
    config.marks.some((known) => known === mark);

  function assertReportable({ reason, subject }: ReportRequest<Reason>): void {
    if (!reasons.has(reason)) throw new UnprocessableError("invalid_reason");
    const isValidPart = (part: string) =>
      part.length > 0 && part.length <= MAX_REPORT_SUBJECT_LENGTH;
    if (subject && !(isValidPart(subject.kind) && isValidPart(subject.id))) {
      throw new UnprocessableError("invalid_subject");
    }
  }

  function decisionFields({ verdict, reason, note }: DecideRequest<DecisionReason>) {
    const text = note?.trim() ?? "";
    if (text.length > MAX_REPORT_NOTE_LENGTH) throw new UnprocessableError("invalid_note");
    if (reason !== undefined && !decisionReasons.has(reason)) {
      throw new UnprocessableError("invalid_decision_reason");
    }
    return {
      outcome: verdict,
      ...(reason !== undefined && { decisionReason: reason }),
      ...(text && { note: text }),
    };
  }

  function serializeExtra(extra: Extra): string {
    const parsed = extraSchema?.safeParse(extra);
    const text = parsed?.success ? JSON.stringify(parsed.data) : undefined;
    if (text === undefined || text.length > MAX_REPORT_EXTRA_LENGTH) {
      throw new UnprocessableError("invalid_extra");
    }
    return text;
  }

  function assertMark(mark: string): void {
    if (!isMark(mark)) throw new UnprocessableError("invalid_mark");
  }

  function toStaffReport(report: Report): Report<Extra, Mark> {
    const parsed = report.extra === null ? undefined : extraSchema?.safeParse(report.extra);
    return {
      ...report,
      extra: parsed?.success ? parsed.data : null,
      mark: isMark(report.mark) ? report.mark : null,
    };
  }

  async function loadReport(ctx: SocialReadContext, id: string) {
    if (!isUuid(id)) return undefined;
    const row = await gameReportExecutor.detail({ id }, systemOf(ctx), ctx.db);
    if (!row || row["tenantId"] !== ctx.db.tenantId) return undefined;
    return { report: toReport(row), version: z.number().parse(row["version"]) };
  }

  const findReport = async (ctx: SocialReadContext, reportId: string) =>
    (await loadReport(ctx, reportId)) ??
    (await loadReport(ctx, idFromFormer(ctx, "report", reportId)));

  async function change(
    ctx: SocialReadContext,
    id: string,
    version: number,
    changes: Record<string, unknown>,
  ): Promise<void> {
    const updated = await gameReportExecutor.update(
      { id, version, changes },
      systemOf(ctx),
      ctx.db,
    );
    if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
  }

  const findRows = (
    ctx: SocialReadContext,
    filters: Filters,
    limit: number,
    sort?: { readonly sort: string; readonly sortDirection: "asc" | "desc" },
  ) =>
    gameReportExecutor.list(
      { filters: [ownTenant(ctx.db.tenantId), ...filters], limit, ...sort },
      systemOf(ctx),
      ctx.db,
    );

  const outcomesOf = (outcome: NonNullable<ReportFilter["outcome"]>) =>
    outcome === "decided" ? Object.values(GameReportVerdicts) : [outcome];

  async function pageOf(
    ctx: SocialReadContext,
    filters: Filters,
    sortDirection: "asc" | "desc",
    request: PageRequest,
  ): Promise<ReportPage<Extra, Mark>> {
    const page = await gameReportExecutor.list(
      {
        filters: [ownTenant(ctx.db.tenantId), ...filters],
        sort: "reportedAt",
        sortDirection,
        limit: pageSizeOf(request.limit),
        ...(request.cursor !== undefined && { cursor: request.cursor }),
      },
      systemOf(ctx),
      ctx.db,
    );
    return {
      reports: page.rows.map((row) => toStaffReport(toReport(row))),
      nextCursor: page.nextCursor,
    };
  }

  function filtersOf({ outcome, reportedId, mark }: ReportFilter<Mark>): Filters[number][] {
    const filters: Filters[number][] = [];
    if (outcome !== undefined) {
      filters.push({ field: "outcome", op: "in", value: outcomesOf(outcome) });
    }
    if (reportedId !== undefined) {
      filters.push({ field: "reportedId", op: "eq", value: reportedId });
    }
    if (mark !== undefined) filters.push({ field: "mark", op: "eq", value: mark });
    return filters;
  }

  const whereOf = (ctx: SocialReadContext, { outcome, reportedId, mark }: ReportFilter<Mark>) => ({
    tenantId: ctx.db.tenantId,
    ...(outcome !== undefined && { outcome: outcomesOf(outcome) }),
    ...(reportedId !== undefined && { reportedId }),
    ...(mark !== undefined && { mark }),
  });

  /** For the staff: every kept report that fits the filter. */
  function listReports(
    ctx: SocialReadContext,
    { limit, cursor, ...filter }: ReportFilter<Mark> & PageRequest = {},
  ): Promise<ReportPage<Extra, Mark>> {
    const direction = filter.outcome === OPEN_REPORT ? "asc" : "desc";
    return pageOf(ctx, filtersOf(filter), direction, { limit, cursor });
  }

  // A reason no longer in `reportReasons` stays listed, so the counts still add up.
  function reasonRank(reason: string): number {
    const known: readonly string[] = config.reasons;
    const rank = known.indexOf(reason);
    return rank === -1 ? config.reasons.length : rank;
  }

  async function breakdownOf(
    ctx: SocialReadContext,
    filter: ReportFilter<Mark>,
    reportedIds: readonly string[],
  ) {
    const players = new Map<
      string,
      { reasons: Map<string, number>; marks: Set<string>; unmarkedCount: number }
    >();
    if (reportedIds.length === 0) return players;
    const rows = await ctx.db.aggregate(
      gameReportTable,
      {
        measure: { fn: "count" },
        groupBy: [{ field: "reportedId" }, { field: "reason" }, { field: "mark" }],
      },
      { ...whereOf(ctx, filter), reportedId: reportedIds },
    );
    for (const { keys, value } of rows) {
      const [reportedId, reason, mark] = keys.map((key) => (key === null ? null : String(key)));
      if (!reportedId || !reason) continue;
      const count = value ?? 0;
      const player = players.get(reportedId) ?? {
        reasons: new Map<string, number>(),
        marks: new Set<string>(),
        unmarkedCount: 0,
      };
      player.reasons.set(reason, (player.reasons.get(reason) ?? 0) + count);
      if (mark) player.marks.add(mark);
      else player.unmarkedCount += count;
      players.set(reportedId, player);
    }
    return players;
  }

  /**
   * For the staff: the players with a report that fits the filter, as many as `reportedPlayerCount`
   * says, in the order of their ids.
   */
  async function listReportedPlayers(
    ctx: SocialReadContext,
    { limit, cursor, ...filter }: ReportFilter<Mark> & PageRequest = {},
  ): Promise<ReportedPlayerPage<Mark>> {
    const size = pageSizeOf(limit);
    const after = cursor === undefined ? undefined : decodeCursor(playerCursorSchema, cursor).after;
    const { groups, truncated } = await gameReportExecutor.aggregate(
      {
        filters: [
          ownTenant(ctx.db.tenantId),
          ...filtersOf(filter),
          ...(after === undefined
            ? []
            : [{ field: "reportedId", op: "gt" as const, value: after }]),
        ],
        aggregate: {
          groupBy: "reportedId",
          measures: [
            { field: "reportedAt", kind: "min" },
            { field: "reportedAt", kind: "max" },
          ],
        },
      },
      systemOf(ctx),
      ctx.db,
    );
    const found = groups.slice(0, size).map(({ key, count, measures }) => ({
      reportedId: String(key),
      reportCount: count,
      earliestReportedAt: instantSchema.parse(measures[0]),
      latestReportedAt: instantSchema.parse(measures[1]),
    }));
    const breakdown = await breakdownOf(
      ctx,
      filter,
      found.map((player) => player.reportedId),
    );
    const last = found.at(-1);
    return {
      players: found.map((player) => {
        const details = breakdown.get(player.reportedId);
        return {
          ...player,
          reasons: [...(details?.reasons ?? [])]
            .toSorted(([one], [other]) => reasonRank(one) - reasonRank(other))
            .map(([reason, reportCount]) => ({ reason, reportCount })),
          unmarkedCount: details?.unmarkedCount ?? 0,
          marks: config.marks.filter((mark) => details?.marks.has(mark)),
        };
      }),
      nextCursor:
        last && (truncated || groups.length > size)
          ? encodeCursor({ after: last.reportedId })
          : null,
    };
  }

  /** For the staff; takes the former id of an imported report too. */
  async function reportById(
    ctx: SocialReadContext,
    reportId: string,
  ): Promise<Report<Extra, Mark> | null> {
    const found = await findReport(ctx, reportId);
    return found ? toStaffReport(found.report) : null;
  }

  async function ownReports(ctx: SocialReadContext, userId: string, request: PageRequest = {}) {
    const { reports, nextCursor } = await pageOf(
      ctx,
      [{ field: "reporterId", op: "eq", value: userId }],
      "desc",
      request,
    );
    return { reports: reports.map(toOwnReport), nextCursor };
  }

  async function countReports(
    ctx: SocialReadContext,
    measure: AggregateSpec["measure"],
    filter: ReportFilter<Mark>,
  ) {
    const [row] = await ctx.db.aggregate(gameReportTable, { measure }, whereOf(ctx, filter));
    return row?.value ?? 0;
  }

  const reportCount = (ctx: SocialReadContext, filter: ReportFilter<Mark>) =>
    countReports(ctx, { fn: "count" }, filter);

  /** How many players have at least one report about them that fits the filter. */
  const reportedPlayerCount = (ctx: SocialReadContext, filter: ReportFilter<Mark>) =>
    countReports(ctx, { fn: "countDistinct", field: "reportedId" }, filter);

  /** Sets the game's own data on a report, once. */
  async function setReportExtra(
    ctx: SocialReadContext,
    reportId: string,
    extra: Extra,
  ): Promise<"set" | "already-set" | "not-found"> {
    const text = serializeExtra(extra);
    const found = await findReport(ctx, reportId);
    if (!found) return "not-found";
    if (found.report.extra !== null) return "already-set";
    await change(ctx, found.report.id, found.version, { extra: text });
    return "set";
  }

  /** Replaces the mark a report had. */
  async function setReportMark(
    ctx: SocialReadContext,
    reportId: string,
    mark: Mark,
  ): Promise<"set" | "not-found"> {
    assertMark(mark);
    const found = await findReport(ctx, reportId);
    if (!found) return "not-found";
    await change(ctx, found.report.id, found.version, { mark });
    return "set";
  }

  /** Decides one report in the name of the signed-in user. */
  async function decide(
    ctx: SocialContext,
    reportId: string,
    request: DecideRequest<DecisionReason>,
  ): Promise<DecideOutcome> {
    const fields = decisionFields(request);
    const found = await findReport(ctx, reportId);
    if (!found) return { kind: "not-found" };
    if (found.report.outcome !== OPEN_REPORT) return { kind: "already-decided" };
    await change(ctx, found.report.id, found.version, {
      ...fields,
      decidedBy: String(ctx.user.id),
      decidedAt: ctx.tz.now(),
    });
    return { kind: "decided", reportedId: found.report.reportedId };
  }

  /** Decides the open reports about a player alike and returns how many there were. */
  async function decideAllAbout(
    ctx: SocialContext,
    userId: string,
    request: DecideAllRequest<DecisionReason>,
  ): Promise<number> {
    // as `decide`, ids from a former system count too; anything else would fail the uuid filter
    const reportIds = request.reportIds
      ?.flatMap((id) => [id, idFromFormer(ctx, "report", id)])
      .filter(isUuid);
    if (reportIds?.length === 0) return 0;
    const changes = {
      ...decisionFields(request),
      decidedBy: String(ctx.user.id),
      decidedAt: ctx.tz.now(),
    };
    await lockPlayers(ctx, userId);
    let decided = 0;
    let rows: readonly Record<string, unknown>[];
    do {
      ({ rows } = await findRows(
        ctx,
        [
          { field: "reportedId", op: "eq", value: userId },
          { field: "outcome", op: "eq", value: OPEN_REPORT },
          ...(reportIds ? [{ field: "id", op: "in" as const, value: reportIds }] : []),
        ],
        MAX_PAGE_SIZE,
      ));
      for (const row of rows) {
        await change(ctx, toReport(row).id, z.number().parse(row["version"]), changes);
      }
      decided += rows.length;
    } while (rows.length > 0);
    return decided;
  }

  async function cooldownEndOf(ctx: SocialContext, userId: string): Promise<number | undefined> {
    if (cooldownHours === undefined) return undefined;
    const since = instantOf(ctx.tz.now().epochMilliseconds - cooldownHours * HOUR_MS);
    const { rows } = await findRows(
      ctx,
      [
        { field: "reporterId", op: "eq", value: String(ctx.user.id) },
        { field: "reportedId", op: "eq", value: userId },
        {
          field: "outcome",
          op: "in",
          value: [GameReportVerdicts.noViolation, GameReportVerdicts.unproven],
        },
        { field: "decidedAt", op: "gt", value: since.toString() },
      ],
      1,
      { sort: "decidedAt", sortDirection: "desc" },
    );
    const decidedAt = rows[0] && toReport(rows[0]).decidedAt;
    return decidedAt ? decidedAt + cooldownHours * HOUR_MS : undefined;
  }

  async function dailyLimitEndOf(ctx: SocialContext): Promise<number | undefined> {
    if (maxReportsPerDay === "unlimited") return undefined;
    const now = ctx.tz.now().epochMilliseconds;
    const startOfUtcDay = now - (now % DAY_MS);
    const { rows } = await findRows(
      ctx,
      [
        { field: "reporterId", op: "eq", value: String(ctx.user.id) },
        { field: "reportedAt", op: "gte", value: instantOf(startOfUtcDay).toString() },
      ],
      maxReportsPerDay,
    );
    return rows.length >= maxReportsPerDay ? startOfUtcDay + DAY_MS : undefined;
  }

  const createReport = (
    ctx: SocialReadContext,
    request: ReportRequest<Reason>,
    fields: Record<string, unknown>,
  ) => {
    const { userId, reason, subject } = request;
    const evidence = request.evidence && cutEvidence(request.evidence);
    return gameReportExecutor.create(
      {
        reportedId: userId,
        reason,
        ...(subject && { subjectKind: subject.kind, subjectId: subject.id }),
        ...(evidence && { evidence }),
        outcome: OPEN_REPORT,
        ...fields,
      },
      systemOf(ctx),
      ctx.db,
    );
  };

  async function report(
    ctx: SocialContext,
    request: ReportRequest<Reason>,
  ): Promise<ReportOutcome> {
    const { userId, subject } = request;
    assertReportable(request);
    const me = String(ctx.user.id);
    if (userId === me) return { kind: "self" };
    // A block between the two does not matter: reporting stays possible.
    if (!(await isPlayer(ctx, userId))) return { kind: "unavailable" };
    await lockPlayers(ctx, me);

    const open = await findRows(
      ctx,
      [
        { field: "reporterId", op: "eq", value: me },
        { field: "reportedId", op: "eq", value: userId },
        { field: "outcome", op: "eq", value: OPEN_REPORT },
        { field: "subjectKind", op: "eq", value: subject?.kind ?? null },
        { field: "subjectId", op: "eq", value: subject?.id ?? null },
      ],
      1,
    );
    if (open.rows.length > 0) return { kind: "already-reported" };
    const cooledDownAt = await cooldownEndOf(ctx, userId);
    const limitResetsAt = await dailyLimitEndOf(ctx);
    if (cooledDownAt !== undefined) {
      return { kind: "cooldown", retryAt: Math.max(cooledDownAt, limitResetsAt ?? 0) };
    }
    if (limitResetsAt !== undefined) return { kind: "daily-limit", retryAt: limitResetsAt };

    const created = await createReport(ctx, request, { reporterId: me, reportedAt: ctx.tz.now() });
    if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
    return { kind: "reported" };
  }

  /**
   * For server-side migration only: takes over a report with its times, past every limit and
   * without asking `isPlayer`.
   */
  async function importReport(
    ctx: SocialReadContext,
    request: ImportReportRequest<Reason, DecisionReason, Extra, Mark>,
  ): Promise<ImportReportOutcome> {
    const { formerId, reporterId, userId, reportedAt, extra, mark, decision } = request;
    assertReportable(request);
    if (formerId === "") throw new UnprocessableError("invalid_former_id");
    if (mark !== undefined) assertMark(mark);
    if (reporterId === userId) return "self";
    const id = idFromFormer(ctx, "report", formerId);
    const fields = {
      id,
      imported: true,
      ...(mark !== undefined && { mark }),
      reporterId,
      reportedAt: instantOf(reportedAt),
      ...(extra !== undefined && { extra: serializeExtra(extra) }),
      ...(decision && {
        ...decisionFields(decision),
        decidedAt: instantOf(decision.decidedAt),
        ...(decision.decidedBy !== undefined && { decidedBy: decision.decidedBy }),
      }),
    };
    await lockPlayers(ctx, reporterId);
    if (await loadReport(ctx, id)) return "already-there";
    const created = await createReport(ctx, request, fields);
    if (created.isSuccess) return "imported";
    // Only this function writes under the derived id, so a stream without a row was forgotten.
    if (created.error.code === "version_conflict") return "forgotten";
    throw reraiseAsKumikoError(created.error);
  }

  /** Forgets reports decided longer ago than `keepDecidedDays`; open ones stay. */
  async function prune(ctx: SocialReadContext & Pick<SocialContext, "tz">): Promise<void> {
    if (keepDecidedDays === "unlimited") return;
    const before = instantOf(ctx.tz.now().epochMilliseconds - keepDecidedDays * DAY_MS).toString();
    let rows: readonly Record<string, unknown>[];
    do {
      ({ rows } = await findRows(
        ctx,
        [{ field: "decidedAt", op: "lt", value: before }],
        MAX_PAGE_SIZE,
      ));
      for (const row of rows) {
        const forgotten = await gameReportExecutor.forget(
          { id: toReport(row).id },
          systemOf(ctx),
          ctx.db,
        );
        if (!forgotten.isSuccess) throw reraiseAsKumikoError(forgotten.error);
      }
    } while (rows.length > 0);
  }

  return {
    report,
    listReports,
    listReportedPlayers,
    reportById,
    ownReports,
    reportCount,
    reportedPlayerCount,
    setReportExtra,
    setReportMark,
    decide,
    decideAllAbout,
    importReport,
    prune,
  };
}
