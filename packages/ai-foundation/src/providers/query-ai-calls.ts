// Reads the `read_ai_calls` projection (filled from ai-call-recorded events, costs
// resolved at apply time) for cost reporting. Takes the reads shared by TenantDb and
// CrossTenantReads: a cross-tenant read (SystemAdmin auditing tenant X's spend) needs an
// explicitly chosen tenant_id, which a tenant-scoped TenantDb narrows back to the caller's.

import type { WhereObject } from "@cosmicdrift/kumiko-framework/db";
import { decodeKeysetCursor, encodeKeysetCursor } from "@cosmicdrift/kumiko-framework/db";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { CrossTenantReads } from "@cosmicdrift/kumiko-types/tenant-db-types";
import * as z from "zod";
import { aiCallsReadTable } from "./ai-calls-read-model.ts";
import type { TokenUsage } from "./types.ts";

export type AiCallsReads = Pick<CrossTenantReads, "selectMany" | "aggregate">;

export const AI_CALLS_DEFAULT_PAGE_SIZE = 50;

export type AiCallsQueryFilters = {
  readonly tenantId: string;
  readonly from: string;
  /** Omitted means no upper bound. */
  readonly to?: string;
  readonly handlerName?: string;
  readonly promptVersion?: string;
  readonly model?: string;
  readonly runId?: string;
  readonly stopReason?: string;
};

export type AiCallsQuery = AiCallsQueryFilters & {
  readonly cursor?: string;
  readonly limit?: number;
};

export type AiCallRow = {
  /** Same as callId; the list renderer deduplicates pages by `id`. */
  readonly id: string;
  readonly callId: string;
  readonly runId: string;
  readonly handlerName: string;
  readonly providerId: string;
  readonly requestedModel: string | undefined;
  readonly respondedModel: string | undefined;
  readonly promptVersion: string;
  readonly stopReason: string;
  readonly usage: TokenUsage | undefined;
  readonly model: string | null;
  readonly inputTokens: number | null;
  /** Whole input: `inputTokens` (uncached) plus cache reads and writes. */
  readonly totalInputTokens: number | null;
  /** Cache reads plus cache writes, the part of `totalInputTokens` not in `inputTokens`. */
  readonly cachedInputTokens: number | null;
  readonly outputTokens: number | null;
  /** True when `usage` is an estimate for a call that was cut short. */
  readonly usageEstimated: boolean | undefined;
  readonly reportedCostUsd: number | undefined;
  readonly requestedEffort: string | undefined;
  readonly appliedEffort: string | undefined;
  readonly requestedMaxTokens: number | undefined;
  readonly appliedMaxTokens: number | undefined;
  /** True when the call was served through the provider's stream. */
  readonly streamed: boolean | undefined;
  /** Null means unpriceable — see resolveAiCallCostUsd. Excluded from
   *  aggregate.totalCostUsd, counted in aggregate.callsWithoutPrice instead. */
  readonly costUsd: number | null;
  readonly createdAt: string;
};

export type AiCallsAggregate = {
  readonly callCount: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly totalCostUsd: number;
  readonly callsWithoutPrice: number;
  /** Events whose payload didn't match the current ai-call schema — never
   *  silently dropped, this is a cost ledger. Excluded from `rows` and from
   *  every other aggregate figure since nothing about them is trustworthy. */
  readonly malformedPayloadCount: number;
};

/** A page requested with a cursor: it skips the aggregate, so it carries none. */
export type AiCallsFollowUpPage = {
  readonly rows: readonly AiCallRow[];
  readonly nextCursor: string | null;
};

/** The first page (no cursor) with the aggregate over the whole window. */
export type AiCallsQueryResult = AiCallsFollowUpPage & {
  readonly aggregate: AiCallsAggregate;
};

export type AiCallRowWithoutCosts = Omit<AiCallRow, "costUsd" | "reportedCostUsd">;
export type AiCallsAggregateWithoutCosts = Omit<
  AiCallsAggregate,
  "totalCostUsd" | "callsWithoutPrice"
>;
export type AiCallsFollowUpPageWithoutCosts = {
  readonly rows: readonly AiCallRowWithoutCosts[];
  readonly nextCursor: string | null;
};
export type AiCallsQueryResultWithoutCosts = AiCallsFollowUpPageWithoutCosts & {
  readonly aggregate: AiCallsAggregateWithoutCosts;
};

/** The result with every cost figure removed (the keys are absent, not null). */
export function withoutCosts(result: AiCallsQueryResult): AiCallsQueryResultWithoutCosts;
export function withoutCosts(result: AiCallsFollowUpPage): AiCallsFollowUpPageWithoutCosts;
export function withoutCosts(
  result: AiCallsQueryResult | AiCallsFollowUpPage,
): AiCallsQueryResultWithoutCosts | AiCallsFollowUpPageWithoutCosts;
export function withoutCosts(
  result: AiCallsQueryResult | AiCallsFollowUpPage,
): AiCallsQueryResultWithoutCosts | AiCallsFollowUpPageWithoutCosts {
  const page: AiCallsFollowUpPageWithoutCosts = {
    rows: result.rows.map(({ costUsd: _costUsd, reportedCostUsd: _reported, ...row }) => row),
    nextCursor: result.nextCursor,
  };
  if (!("aggregate" in result)) return page;
  const { totalCostUsd: _total, callsWithoutPrice: _unpriced, ...aggregate } = result.aggregate;
  return { ...page, aggregate };
}

export type AiCallReadRow = {
  readonly id: string;
  readonly runId: string;
  readonly handlerName: string;
  readonly providerId: string;
  readonly requestedModel: string | null;
  readonly respondedModel: string | null;
  readonly model: string | null;
  readonly promptVersion: string;
  readonly stopReason: string;
  readonly requestedEffort: string | null;
  readonly appliedEffort: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheCreationInputTokens: number | null;
  readonly cacheReadInputTokens: number | null;
  readonly requestedMaxTokens: number | null;
  readonly appliedMaxTokens: number | null;
  readonly usageEstimated: boolean | null;
  readonly streamed: boolean | null;
  readonly reportedCostUsd: number | null;
  readonly costUsd: number | null;
  readonly createdAt: Temporal.Instant;
};

function toAiCallUsage(row: AiCallReadRow): TokenUsage | undefined {
  if (row.inputTokens === null || row.outputTokens === null) return undefined;
  return {
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    ...(row.cacheCreationInputTokens !== null && {
      cacheCreationInputTokens: row.cacheCreationInputTokens,
    }),
    ...(row.cacheReadInputTokens !== null && { cacheReadInputTokens: row.cacheReadInputTokens }),
  };
}

export function toAiCallRow(row: AiCallReadRow): AiCallRow {
  const cachedTokens = (row.cacheReadInputTokens ?? 0) + (row.cacheCreationInputTokens ?? 0);
  return {
    id: row.id,
    callId: row.id,
    runId: row.runId,
    handlerName: row.handlerName,
    providerId: row.providerId,
    requestedModel: row.requestedModel ?? undefined,
    respondedModel: row.respondedModel ?? undefined,
    promptVersion: row.promptVersion,
    stopReason: row.stopReason,
    usage: toAiCallUsage(row),
    model: row.model,
    inputTokens: row.inputTokens,
    totalInputTokens: row.inputTokens === null ? null : row.inputTokens + cachedTokens,
    cachedInputTokens: row.inputTokens === null ? null : cachedTokens,
    outputTokens: row.outputTokens,
    usageEstimated: row.usageEstimated ?? undefined,
    reportedCostUsd: row.reportedCostUsd ?? undefined,
    requestedEffort: row.requestedEffort ?? undefined,
    appliedEffort: row.appliedEffort ?? undefined,
    requestedMaxTokens: row.requestedMaxTokens ?? undefined,
    appliedMaxTokens: row.appliedMaxTokens ?? undefined,
    streamed: row.streamed ?? undefined,
    costUsd: row.costUsd,
    // Always three fractional digits, even for whole seconds or sub-ms instants.
    createdAt: row.createdAt.toString({ fractionalSecondDigits: 3 }),
  };
}

function buildWhere(filters: AiCallsQueryFilters, createdAt?: WhereObject[string]): WhereObject {
  return {
    tenantId: filters.tenantId,
    createdAt: createdAt ?? {
      gte: Temporal.Instant.from(filters.from),
      ...(filters.to === undefined ? {} : { lte: Temporal.Instant.from(filters.to) }),
    },
    malformed: false,
    ...(filters.handlerName !== undefined && { handlerName: filters.handlerName }),
    ...(filters.promptVersion !== undefined && { promptVersion: filters.promptVersion }),
    ...(filters.model !== undefined && { model: filters.model }),
    ...(filters.runId !== undefined && { runId: filters.runId }),
    ...(filters.stopReason !== undefined && { stopReason: filters.stopReason }),
  };
}

const NEWEST_FIRST = [
  { col: "createdAt", direction: "desc" },
  { col: "id", direction: "desc" },
] as const;

export type AiCallsCursorPosition = {
  readonly createdAt: Temporal.Instant;
  readonly id: string;
};

const callIdSchema = z.guid();

export function parseAiCallsCursor(cursor: string): AiCallsCursorPosition | undefined {
  try {
    const { id, sortValue } = decodeKeysetCursor(cursor);
    if (typeof sortValue !== "string" || !callIdSchema.safeParse(id).success) return undefined;
    return { createdAt: Temporal.Instant.from(sortValue), id };
  } catch {
    // skip: any decode or parse failure means the cursor is not one of ours
    return undefined;
  }
}

// A where-object has no OR, so the keyset "(createdAt, id) < (c, i)" is two reads: the rows
// that share the cursor's createdAt with a smaller id, then the strictly older rows.
async function fetchPageAfterCursor(
  reads: AiCallsReads,
  filters: AiCallsQueryFilters,
  position: AiCallsCursorPosition,
  limit: number,
): Promise<readonly AiCallReadRow[]> {
  const from = Temporal.Instant.from(filters.from);
  const to = filters.to === undefined ? undefined : Temporal.Instant.from(filters.to);
  const { createdAt: cursorAt, id: cursorId } = position;
  const collected: AiCallReadRow[] = [];

  const cursorInWindow =
    Temporal.Instant.compare(cursorAt, from) >= 0 &&
    (to === undefined || Temporal.Instant.compare(cursorAt, to) <= 0);
  if (cursorInWindow) {
    collected.push(
      ...(await reads.selectMany<AiCallReadRow>(
        aiCallsReadTable,
        { ...buildWhere(filters, { gte: cursorAt, lte: cursorAt }), id: { lt: cursorId } },
        { orderBy: NEWEST_FIRST, limit },
      )),
    );
  }

  const remaining = limit - collected.length;
  if (remaining > 0 && Temporal.Instant.compare(cursorAt, from) > 0) {
    const olderBound =
      to !== undefined && Temporal.Instant.compare(cursorAt, to) > 0
        ? { lte: to }
        : { lt: cursorAt };
    collected.push(
      ...(await reads.selectMany<AiCallReadRow>(
        aiCallsReadTable,
        buildWhere(filters, { gte: from, ...olderBound }),
        { orderBy: NEWEST_FIRST, limit: remaining },
      )),
    );
  }
  return collected;
}

async function fetchPage(
  reads: AiCallsReads,
  query: AiCallsQuery,
  limit: number,
): Promise<readonly AiCallReadRow[]> {
  if (query.cursor === undefined) {
    return reads.selectMany<AiCallReadRow>(aiCallsReadTable, buildWhere(query), {
      orderBy: NEWEST_FIRST,
      limit,
    });
  }
  const position = parseAiCallsCursor(query.cursor);
  if (!position) throw new Error("queryAiCalls: invalid cursor");
  return fetchPageAfterCursor(reads, query, position, limit);
}

export type AiCallUsageWindow = Pick<AiCallsQueryFilters, "tenantId" | "from" | "to">;

export type AiCallUsageSum = {
  readonly callCount: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  /** Calls left out of every figure because their payload no longer matches the ai-call schema. */
  readonly malformedPayloadCount: number;
};

type TokenColumn =
  "inputTokens" | "outputTokens" | "cacheCreationInputTokens" | "cacheReadInputTokens";

async function countRows(reads: AiCallsReads, where: WhereObject): Promise<number> {
  const rows = await reads.aggregate(aiCallsReadTable, { measure: { fn: "count" } }, where);
  return rows[0]?.value ?? 0;
}

async function sumColumn(
  reads: AiCallsReads,
  field: TokenColumn | "costUsd",
  where: WhereObject,
): Promise<number> {
  const rows = await reads.aggregate(aiCallsReadTable, { measure: { fn: "sum", field } }, where);
  return rows[0]?.value ?? 0;
}

export async function sumAiCallUsage(
  reads: AiCallsReads,
  window: AiCallUsageWindow,
): Promise<AiCallUsageSum> {
  const where = buildWhere(window);
  const [
    callCount,
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    malformedPayloadCount,
  ] = await Promise.all([
    countRows(reads, where),
    sumColumn(reads, "inputTokens", where),
    sumColumn(reads, "outputTokens", where),
    sumColumn(reads, "cacheCreationInputTokens", where),
    sumColumn(reads, "cacheReadInputTokens", where),
    countRows(reads, { ...where, malformed: true }),
  ]);
  return {
    callCount,
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    malformedPayloadCount,
  };
}

async function aggregateWindow(
  reads: AiCallsReads,
  filters: AiCallsQueryFilters,
): Promise<AiCallsAggregate> {
  const where = buildWhere(filters);
  const [
    callCount,
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    totalCostUsd,
    callsWithoutPrice,
    malformedPayloadCount,
  ] = await Promise.all([
    countRows(reads, where),
    sumColumn(reads, "inputTokens", where),
    sumColumn(reads, "outputTokens", where),
    sumColumn(reads, "cacheCreationInputTokens", where),
    sumColumn(reads, "cacheReadInputTokens", where),
    sumColumn(reads, "costUsd", where),
    countRows(reads, { ...where, costUsd: null }),
    countRows(reads, { ...where, malformed: true }),
  ]);
  return {
    callCount,
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    totalCostUsd,
    callsWithoutPrice,
    malformedPayloadCount,
  };
}

export function queryAiCalls(
  reads: AiCallsReads,
  query: AiCallsQuery & { readonly cursor?: undefined },
): Promise<AiCallsQueryResult>;
export function queryAiCalls(
  reads: AiCallsReads,
  query: AiCallsQuery & { readonly cursor: string },
): Promise<AiCallsFollowUpPage>;
export function queryAiCalls(
  reads: AiCallsReads,
  query: AiCallsQuery,
): Promise<AiCallsQueryResult | AiCallsFollowUpPage>;
export async function queryAiCalls(
  reads: AiCallsReads,
  query: AiCallsQuery,
): Promise<AiCallsQueryResult | AiCallsFollowUpPage> {
  const pageSize = query.limit ?? AI_CALLS_DEFAULT_PAGE_SIZE;
  const fetched = await fetchPage(reads, query, pageSize + 1);
  const pageRows = fetched.slice(0, pageSize);
  const lastOfPage = pageRows[pageRows.length - 1];
  const nextCursor =
    fetched.length > pageSize && lastOfPage
      ? encodeKeysetCursor(
          lastOfPage.createdAt.toString({ fractionalSecondDigits: 3 }),
          lastOfPage.id,
        )
      : null;

  const rows = pageRows.map(toAiCallRow);
  if (query.cursor !== undefined) return { rows, nextCursor };

  return { rows, nextCursor, aggregate: await aggregateWindow(reads, query) };
}
