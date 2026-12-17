import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { access, defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY, refuseTokenSession } from "../../shared/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { parseScopeNames } from "../parse-scope-names.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { API_TOKEN_SOURCE } from "../web/constants.ts";

// Batches scanned per call while searching: 50 x 200 tokens; a longer tail needs a narrower search.
const MAX_SCAN_BATCHES = 50;
const MAX_IDS = 100;
const REVOKED_BY_KEY = "pat.admin.revoked.by";

type AdminTokenRow = {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  meta: string | null;
  kind: string;
  scopes: string;
  createdAt: unknown;
  expiresAt: { epochMilliseconds: number } | null;
  revokedAt: { epochMilliseconds: number } | null;
  lastUsedAt: unknown;
  revokedBy: string | null;
};

function statusOf(row: AdminTokenRow): "active" | "revoked" | "expired" {
  if (row.revokedAt !== null) return "revoked";
  return isExpiredAt(row.expiresAt) ? "expired" : "active";
}

type ScanArgs = {
  readonly tenantId: TenantId;
  readonly id: string | undefined;
  readonly ids: readonly string[] | undefined;
  readonly cursor: string | undefined;
  readonly needle: string | undefined;
  readonly limit: number;
};

function matchesNeedle(row: AdminTokenRow, name: string, needle: string | undefined): boolean {
  return (
    !needle || name.toLowerCase().includes(needle) || row.prefix.toLowerCase().includes(needle)
  );
}

// One batch of the tenant's tokens, newest first. A lookup by `id`/`ids` is a plain match that the
// cursor narrows, so neither overwrites the other.
async function fetchTokenBatch(
  db: TenantDb,
  args: ScanArgs,
  after: string | undefined,
): Promise<readonly AdminTokenRow[]> {
  const { id, ids } = args;
  const rows = await selectMany<AdminTokenRow>(
    db,
    apiTokenTable,
    {
      tenantId: args.tenantId,
      ...(id !== undefined
        ? { id }
        : ids !== undefined
          ? { id: { in: ids } }
          : after !== undefined && { id: { lt: after } }),
    },
    { orderBy: { col: "id", direction: "desc" }, limit: MAX_LIST_LIMIT },
  );
  const isLookup = id !== undefined || ids !== undefined;
  return isLookup && after !== undefined ? rows.filter((r) => r.id < after) : rows;
}

// Without a search one batch fills the page; with one, batches are scanned until the page is full.
async function scanTokens(
  db: TenantDb,
  args: ScanArgs,
): Promise<{ page: { row: AdminTokenRow; name: string }[]; nextCursor: string | null }> {
  const page: { row: AdminTokenRow; name: string }[] = [];
  let last = args.cursor;
  let exhausted = false;
  const isLookup = args.id !== undefined || args.ids !== undefined;
  for (let batch = 0; batch < MAX_SCAN_BATCHES && !exhausted && page.length < args.limit; batch++) {
    const rows = await fetchTokenBatch(db, args, last);
    const names = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, (r) =>
      decryptStoredPii(r.name, "name", "pat:admin-list"),
    );
    for (const [i, row] of rows.entries()) {
      last = row.id;
      const name = names[i] ?? "";
      if (!matchesNeedle(row, name, args.needle)) continue;
      page.push({ row, name });
      if (page.length === args.limit) break;
    }
    // A lookup is one fetch; otherwise a short batch is the end of the table.
    exhausted = isLookup || rows.length < MAX_LIST_LIMIT;
  }
  return { page, nextCursor: exhausted && page.length < args.limit ? null : (last ?? null) };
}

// Every token of the tenant, whoever minted it, metadata only. tenantId comes from the caller's
// session, the table is queried through the tenant-filtered db.
export const adminListPatQuery = defineQueryHandler({
  name: "admin-list",
  schema: z.object({
    limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
    // Point lookup for one token, revoked or old ones included: the list is capped, the alert job is not.
    id: z.uuid().optional(),
    // Lookup of up to 100 known tokens at once (labels for the token log).
    ids: z.array(z.uuid()).min(1).max(MAX_IDS).optional(),
    // Paging, newest first: the tokens below this id. Take it from `nextCursor` of the previous page.
    cursor: z.uuid().optional(),
    // Name or prefix, case-insensitive. The name is stored encrypted, so this scans and decrypts.
    search: z.string().max(128).optional(),
  }),
  access: { roles: access.admin },
  liveSources: [API_TOKEN_SOURCE],
  description:
    "Lists every personal access token of the caller's tenant, including revoked and expired ones, with owner, kind, scopes, status, created, expiry and last-use time, and never the token secret; use it to see which tokens exist and who holds them. Newest first with cursor paging: the next page is loaded with `cursor`, `nextCursor` is null at the end; `search` finds tokens by name or prefix.",
  handler: async (query, ctx) => {
    refuseTokenSession(query.user);
    const { id, ids, cursor, search } = query.payload;
    const limit = query.payload.limit ?? MAX_LIST_LIMIT;
    const { page, nextCursor } = await scanTokens(ctx.db, {
      tenantId: query.user.tenantId,
      id,
      ids,
      cursor,
      needle: search?.trim().toLowerCase(),
      limit,
    });
    const rows = page.map((p) => p.row);
    // A revoker without a user row (system identity) is no uuid and stays as written.
    const ownerNames = await resolveUserDisplayNames(ctx.db, [
      ...new Set(
        rows
          .flatMap((r) => (r.revokedBy === null ? [r.userId] : [r.userId, r.revokedBy]))
          .filter((id) => z.uuid().safeParse(id).success),
      ),
    ]);
    const i18n = createDeclaredI18n(ctx.registry);
    const revokedLabel = (r: AdminTokenRow): string | null => {
      if (r.revokedAt === null) return null;
      const when = new Intl.DateTimeFormat(ctx.locale, {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: ctx.tz.user,
      }).format(r.revokedAt.epochMilliseconds);
      if (r.revokedBy === null) return when;
      const name = ownerNames.get(r.revokedBy) ?? r.revokedBy;
      return `${when}\n${i18n.t(REVOKED_BY_KEY, ctx.locale, { name })}`;
    };
    const out = page.map(({ row: r, name }) => ({
      id: r.id,
      userId: r.userId,
      ownerName: ownerNames.get(r.userId) ?? r.userId,
      name,
      prefix: r.prefix,
      meta: r.meta,
      kind: r.kind,
      scopes: parseScopeNames(r.scopes),
      status: statusOf(r),
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      revokedAt: r.revokedAt,
      revokedBy: r.revokedBy,
      // Two lines for the list cell: when, then who. Empty for tokens that are still valid.
      revoked: revokedLabel(r),
    }));
    return { rows: out, nextCursor };
  },
});
