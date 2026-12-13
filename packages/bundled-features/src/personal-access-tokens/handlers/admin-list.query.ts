import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY, refuseTokenSession } from "../../shared/index.ts";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { parseScopeNames } from "../parse-scope-names.ts";
import { apiTokenTable } from "../schema/api-token.ts";

const REVOKED_BY_KEY = "pat.admin.revoked.by";

type AdminTokenRow = {
  id: string;
  userId: string;
  name: string;
  prefix: string;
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

// Every token of the tenant, whoever minted it, metadata only. tenantId comes from the caller's
// session, the table is queried through the tenant-filtered db.
export const adminListPatQuery = defineQueryHandler({
  name: "admin-list",
  schema: z.object({
    limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional(),
    // Point lookup for one token, revoked or old ones included: the list is capped, the alert job is not.
    id: z.uuid().optional(),
    // Paging: the tokens below this id, so a caller can walk past the cap (newest first).
    before: z.uuid().optional(),
  }),
  access: { roles: access.admin },
  description:
    "Lists every personal access token of the caller's tenant, including revoked and expired ones, with owner, kind, scopes, status, created, expiry and last-use time, and never the token secret; use it to see which tokens exist and who holds them.",
  handler: async (query, ctx) => {
    refuseTokenSession(query.user);
    const matched = await selectMany<AdminTokenRow>(
      ctx.db,
      apiTokenTable,
      {
        tenantId: query.user.tenantId,
        // The id wins as a plain match; `before` then narrows it below, so neither overwrites the other.
        ...(query.payload.id !== undefined
          ? { id: query.payload.id }
          : query.payload.before !== undefined && { id: { lt: query.payload.before } }),
      },
      {
        orderBy: { col: "id", direction: "desc" },
        limit: query.payload.limit ?? MAX_LIST_LIMIT,
      },
    );
    const { id, before } = query.payload;
    const rows =
      id !== undefined && before !== undefined ? matched.filter((r) => r.id < before) : matched;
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
    const out = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (r) => ({
      id: r.id,
      userId: r.userId,
      ownerName: ownerNames.get(r.userId) ?? r.userId,
      name: await decryptStoredPii(r.name, "name", "pat:admin-list"),
      prefix: r.prefix,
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
    return { rows: out, nextCursor: null };
  },
});
