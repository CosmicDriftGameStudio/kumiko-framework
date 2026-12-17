import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import { refuseTokenSession } from "../../shared/index.ts";
import { type AccessLogDetails, accessLogTable } from "../access-log.ts";
import {
  TOKEN_REJECTED_ACTION,
  TOKEN_REJECTION_REASONS,
  TOKEN_SUBJECT_TYPE,
} from "../web/constants.ts";

const log = createFallbackLogger("token-access-query");

const DEFAULT_LIMIT = 50;
const MAX_SCAN_BATCHES = 20;
const MAX_SEARCH_TOKEN_PAGES = 20;
// Same cap as the `ids` parameter of the token list; a page holds at most `limit` (100) rows.
const MAX_LABEL_IDS = 100;
const OUTCOMES = ["ok", "error", "rejected"] as const;
type TokenOutcome = (typeof OUTCOMES)[number];

// The patAdminList query of personal-access-tokens, called by name: audit must not import that
// feature, which in turn binds audit.
const PAT_ADMIN_LIST_QUERY = "personal-access-tokens:query:admin-list";

const outcomeFilterSchema = z.strictObject({
  field: z.literal("outcome"),
  op: z.literal("in"),
  value: z.array(z.enum(OUTCOMES)).max(OUTCOMES.length),
});

const reasonFilterSchema = z.strictObject({
  field: z.literal("reason"),
  op: z.literal("in"),
  value: z.array(z.enum(TOKEN_REJECTION_REASONS)).max(TOKEN_REJECTION_REASONS.length),
});

type LogRow = {
  readonly id: string;
  readonly occurredAt: Temporal.Instant;
  readonly actorId: string;
  readonly subjectId: string;
  readonly action: string;
  readonly details: AccessLogDetails;
};

const patListSchema = z.object({
  rows: z.array(z.object({ id: z.string(), name: z.string(), prefix: z.string() })),
  nextCursor: z.string().nullable(),
});

export type TokenReader = (
  payload: Record<string, unknown>,
) => Promise<z.infer<typeof patListSchema>>;

// The name is stored encrypted, so the token list does the name search; only a search walks it.
// Every page decrypts up to a page of names, so the walk stops after a few pages instead of reading the whole tenant.
export async function findSearchHits(
  readTokens: TokenReader,
  needle: string,
): Promise<{ readonly hits: Set<string>; readonly truncated: boolean }> {
  const hits = new Set<string>();
  let tokenCursor: string | null = null;
  let truncated = false;
  for (let pageNumber = 0; pageNumber < MAX_SEARCH_TOKEN_PAGES; pageNumber++) {
    const page: z.infer<typeof patListSchema> = await readTokens({
      search: needle,
      ...(tokenCursor !== null && { cursor: tokenCursor }),
    });
    for (const t of page.rows) hits.add(t.id);
    tokenCursor = page.nextCursor;
    if (tokenCursor === null) break;
    truncated = pageNumber === MAX_SEARCH_TOKEN_PAGES - 1;
  }
  return { hits, truncated };
}

// Labels only for the tokens on this page: one lookup by id instead of the whole token list.
async function labelsOf(
  readTokens: TokenReader,
  rows: readonly LogRow[],
): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const shown = [...new Set(rows.map((r) => r.subjectId))].filter(
    (id) => z.uuid().safeParse(id).success,
  );
  if (shown.length === 0) return labels;
  const page = await readTokens({ ids: shown.slice(0, MAX_LABEL_IDS) });
  for (const t of page.rows) labels.set(t.id, `${t.name} (${t.prefix})`);
  return labels;
}

function outcomeOf(row: LogRow): TokenOutcome {
  if (row.action === TOKEN_REJECTED_ACTION) return "rejected";
  return row.details["outcome"] === "error" ? "error" : "ok";
}

function numberOrNull(value: string | number | boolean | undefined): number | null {
  return typeof value === "number" ? value : null;
}

function stringOrNull(value: string | number | boolean | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

type PageFetcher = (cursor: string | undefined) => Promise<readonly LogRow[]>;

// jsonb outcome cannot be filtered in SQL, so a page is filled by scanning batches.
async function scanMatchingRows(
  fetchPage: PageFetcher,
  before: string | undefined,
  isWanted: (row: LogRow) => boolean,
  limit: number,
): Promise<{ matched: LogRow[]; cursor: string | undefined; exhausted: boolean }> {
  const matched: LogRow[] = [];
  let cursor = before;
  let exhausted = false;
  for (let batch = 0; batch < MAX_SCAN_BATCHES && matched.length < limit && !exhausted; batch++) {
    const rows = await fetchPage(cursor);
    exhausted = rows.length < limit;
    for (const row of rows) {
      cursor = row.id;
      if (isWanted(row)) matched.push(row);
      if (matched.length === limit) {
        exhausted = false;
        break;
      }
    }
  }
  return { matched, cursor, exhausted };
}

function toAccessRow(r: LogRow, labels: ReadonlyMap<string, string>) {
  const outcome = outcomeOf(r);
  const rejected = outcome === "rejected";
  return {
    id: r.id,
    occurredAt: r.occurredAt.toString(),
    tokenId: r.subjectId,
    token: labels.get(r.subjectId) ?? r.subjectId,
    userId: r.actorId,
    tool: rejected ? stringOrNull(r.details["tool"]) : r.action,
    // A refused call read nothing; saying 0 keeps the phone card (which drops empty values) telling that.
    rowCount: rejected ? 0 : numberOrNull(r.details["rowCount"]),
    durationMs: numberOrNull(r.details["durationMs"]),
    outcome,
    refusals: rejected ? (numberOrNull(r.details["repeats"]) ?? 1) : null,
    reason: rejected ? String(r.details["reason"] ?? "") : null,
    argKeys: typeof r.details["argKeys"] === "string" ? r.details["argKeys"] : null,
  };
}

export const tokenAccessQuery = defineQueryHandler({
  name: "token-access",
  description:
    "Lists which personal access token called which tool, newest first with cursor paging: time, token, owner, tool, number of rows returned, duration, outcome (ok, error, rejected) and, for refused calls, the reason and how often it happened in that minute; filterable by token, tool, time range and outcome, and searchable by token name or prefix; the next page is loaded with `cursor`, `nextCursor` is null at the end. Argument values are never stored, only the argument names.",
  schema: z
    .object({
      tokenId: z.string().max(128).optional(),
      tool: z.string().max(64).optional(),
      search: z.string().max(128).optional(),
      from: z.iso.datetime().optional(),
      to: z.iso.datetime().optional(),
      filters: z
        .array(z.union([outcomeFilterSchema, reasonFilterSchema]))
        .max(2)
        .optional(),
      cursor: z.uuid().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .refine((v) => !v.from || !v.to || v.from <= v.to, {
      message: "`from` must be less than or equal to `to`",
      path: ["from"],
    }),
  access: { roles: access.admin },
  systemScope: true,
  handler: async (query, ctx) => {
    refuseTokenSession(query.user);
    const p = query.payload;
    const limit = p.limit ?? DEFAULT_LIMIT;
    const filterValues = (field: "outcome" | "reason"): readonly string[] =>
      (p.filters ?? []).filter((f) => f.field === field).flatMap((f) => f.value);
    const wanted = new Set<string>(filterValues("outcome"));
    const wantedReasons = new Set<string>(filterValues("reason"));
    const db = ctx.systemDb.assertTenantMatch(query.user.tenantId);
    const range = {
      ...(p.from && { gte: Temporal.Instant.from(p.from) }),
      ...(p.to && { lte: Temporal.Instant.from(p.to) }),
    };
    const fetchPage: PageFetcher = (cursor) =>
      db.selectMany<LogRow>(
        accessLogTable,
        {
          tenantId: query.user.tenantId,
          subjectType: TOKEN_SUBJECT_TYPE,
          ...(p.tokenId !== undefined && { subjectId: p.tokenId }),
          ...(p.tool !== undefined && { action: p.tool }),
          ...(Object.keys(range).length > 0 && { occurredAt: range }),
          ...(cursor !== undefined && { id: { lt: cursor } }),
        },
        { orderBy: { col: "id", direction: "desc" }, limit },
      );
    // Without the feature (not mounted or switched off for the tenant) rows keep the token id as label.
    const patAvailable =
      ctx.registry.getFeature("personal-access-tokens") !== undefined &&
      (await ctx.hasFeature("personal-access-tokens"));
    const readTokens = async (
      payload: Record<string, unknown>,
    ): Promise<z.infer<typeof patListSchema>> => {
      const page = patListSchema.safeParse(await ctx.dispatch.query(PAT_ADMIN_LIST_QUERY, payload));
      return page.success ? page.data : { rows: [], nextCursor: null };
    };

    const needle = p.search?.trim().toLowerCase();
    const { hits: searchHits, truncated: searchTruncated } =
      needle && patAvailable
        ? await findSearchHits(readTokens, needle)
        : { hits: new Set<string>(), truncated: false };
    if (searchTruncated) {
      log.warn("token name search stopped before the end of the token list", {
        tenantId: query.user.tenantId,
        pages: MAX_SEARCH_TOKEN_PAGES,
      });
    }
    const matchesSearch = (row: LogRow): boolean =>
      !needle || row.subjectId === needle || searchHits.has(row.subjectId);
    const { matched, cursor, exhausted } = await scanMatchingRows(
      fetchPage,
      p.cursor,
      (row) =>
        (wanted.size === 0 || wanted.has(outcomeOf(row))) &&
        (wantedReasons.size === 0 || wantedReasons.has(String(row.details["reason"] ?? ""))) &&
        matchesSearch(row),
      limit,
    );

    const labels = patAvailable ? await labelsOf(readTokens, matched) : new Map<string, string>();

    return {
      rows: matched.map((r) => toAccessRow(r, labels)),
      nextCursor: exhausted ? null : (cursor ?? null),
      ...(searchTruncated && { searchTruncated }),
    };
  },
});
