import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler, MAX_LIST_LIMIT } from "@cosmicdrift/kumiko-framework/engine";
import { mapWithConcurrency } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { decryptStoredPii, KMS_POOL_CONCURRENCY, refuseTokenSession } from "../../shared/index.ts";
import { isExpiredAt } from "../expiry.ts";
import { parseScopeNames } from "../parse-scope-names.ts";
import { apiTokenTable } from "../schema/api-token.ts";

type AdminTokenRow = {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  kind: string;
  scopes: string;
  createdAt: unknown;
  expiresAt: { epochMilliseconds: number } | null;
  revokedAt: unknown;
  lastUsedAt: unknown;
};

function statusOf(row: AdminTokenRow): "active" | "revoked" | "expired" {
  if (row.revokedAt !== null) return "revoked";
  return isExpiredAt(row.expiresAt) ? "expired" : "active";
}

// Every token of the tenant, whoever minted it, metadata only. tenantId comes from the caller's
// session, the table is queried through the tenant-filtered db.
export const adminListPatQuery = defineQueryHandler({
  name: "admin-list",
  schema: z.object({ limit: z.number().int().positive().max(MAX_LIST_LIMIT).optional() }),
  access: { roles: access.admin },
  description:
    "Lists every personal access token of the caller's tenant, including revoked and expired ones, with owner, kind, scopes, status, created, expiry and last-use time, and never the token secret; use it to see which tokens exist and who holds them.",
  handler: async (query, ctx) => {
    refuseTokenSession(query.user);
    const rows = await selectMany<AdminTokenRow>(
      ctx.db,
      apiTokenTable,
      { tenantId: query.user.tenantId },
      {
        orderBy: { col: "id", direction: "desc" },
        limit: query.payload.limit ?? MAX_LIST_LIMIT,
      },
    );
    const out = await mapWithConcurrency(rows, KMS_POOL_CONCURRENCY, async (r) => ({
      id: r.id,
      userId: r.userId,
      name: await decryptStoredPii(r.name, "name", "pat:admin-list"),
      prefix: r.prefix,
      kind: r.kind,
      scopes: parseScopeNames(r.scopes),
      status: statusOf(r),
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      lastUsedAt: r.lastUsedAt,
      revokedAt: r.revokedAt,
    }));
    return { rows: out, nextCursor: null };
  },
});
