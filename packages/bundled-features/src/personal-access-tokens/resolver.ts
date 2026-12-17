import type { TokenVerifier } from "@cosmicdrift/kumiko-framework/api";
import type { DbConnection } from "@cosmicdrift/kumiko-framework/db";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  type EffectiveFeaturesResolver,
  isFeatureEnabledForTenant,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import type { AuthProviderBuildDeps } from "../auth-foundation/index.ts";
import { resolveLiveTenantRoles } from "../tenant/index.ts";
import { isExpiredAt } from "./expiry.ts";
import { hashPatToken } from "./hash.ts";
import { parseScopeNames } from "./parse-scope-names.ts";
import { apiTokenTable } from "./schema/api-token.ts";
import { touchTokenLastUsed } from "./touch-last-used.ts";
import {
  MCP_TOKEN_PREFIX,
  PAT_DEFAULT_KINDS,
  PAT_FEATURE,
  PAT_LAST_USED_RESOLUTION_MS,
  type PatKind,
} from "./web/constants.ts";
import { expandScopes, type PatScopeConfig } from "./web/scopes.ts";

const log = createFallbackLogger("pat-resolver");

// Hot-path resolver — raw-DB like session-callbacks (a dispatcher roundtrip on
// every request buys nothing here). Hash the bearer token, point-read the row,
// reject revoked/expired, resolve LIVE roles, expand granted scopes into
// allowedQns. Any failure returns null so the middleware answers a uniform 401
// with no oracle about which check failed.
export function createPatResolver(opts: {
  readonly db: DbConnection;
  readonly scopes: PatScopeConfig;
  // Per-tenant feature state (tier engine, feature toggles). Without it every tenant counts as enabled.
  readonly effectiveFeatures: EffectiveFeaturesResolver;
  readonly onTokenRefused?: AuthProviderBuildDeps["onTokenRefused"];
  /** Kinds the app allows; a stored token of another kind is no token. Default only `api`. */
  readonly kinds?: readonly PatKind[];
}): TokenVerifier {
  const { db, scopes, effectiveFeatures, onTokenRefused, kinds = PAT_DEFAULT_KINDS } = opts;
  // A failing report must not change the answer: the caller still gets the uniform 401.
  const reportRefused = async (
    row: { id: string; userId: string; tenantId: string },
    reason: "revoked" | "expired" | "kind_not_allowed",
  ): Promise<void> => {
    try {
      // @cast-boundary db-row → branded id: stored from a valid SessionUser.tenantId at create
      await onTokenRefused?.({
        tenantId: row.tenantId as TenantId,
        userId: row.userId,
        tokenId: row.id,
        reason,
      });
    } catch (error) {
      log.error("token refusal could not be reported", { cause: error });
    }
  };
  // Throttled in SQL, so a busy token costs one write per interval. A failed touch must not turn a
  // valid token into a 401.
  const markUsed = async (tenantId: TenantId, tokenId: string): Promise<void> => {
    try {
      await touchTokenLastUsed(db, { tenantId, tokenId });
    } catch (error) {
      log.error("token lastUsedAt could not be updated", { cause: error });
    }
  };
  return async (rawToken: string): Promise<SessionUser | null> => {
    const row = await fetchOne<{
      id: string;
      userId: string;
      tenantId: string;
      scopes: string;
      kind: string;
      revokedAt: unknown;
      expiresAt: { epochMilliseconds: number } | null;
      lastUsedAt: { epochMilliseconds: number } | null;
    }>(db, apiTokenTable, { tokenHash: hashPatToken(rawToken) });
    if (!row) return null;
    // The prefix and the stored kind must agree; a mismatch is no token.
    if ((row.kind === "mcp") !== rawToken.startsWith(MCP_TOKEN_PREFIX)) return null;
    if (row.revokedAt !== null) {
      await reportRefused(row, "revoked");
      return null;
    }
    if (isExpiredAt(row.expiresAt)) {
      await reportRefused(row, "expired");
      return null;
    }
    // Tokens minted before the app narrowed `kinds` stop working at once, like a revoked token.
    if (!kinds.includes(row.kind === "mcp" ? "mcp" : "api")) {
      await reportRefused(row, "kind_not_allowed");
      return null;
    }
    // @cast-boundary db-row → branded id: stored from a valid SessionUser.tenantId at create
    const tenantId = row.tenantId as TenantId;
    // Switching the feature off for a tenant must end its tokens at once; same 401 as an unknown token.
    if (!(await isFeatureEnabledForTenant(effectiveFeatures, tenantId, PAT_FEATURE))) return null;
    const live = await resolveLiveTenantRoles(db, row.userId, row.tenantId);
    // Blocked, removed and unknown principals all get the same 401 as an unknown token: no status oracle.
    if (live.kind !== "active") return null;
    // The row was just read: a recently used token needs no UPDATE at all. The UPDATE keeps its own
    // condition for parallel pods that read the same stale value.
    if (
      row.lastUsedAt === null ||
      getTemporal().Now.instant().epochMilliseconds - row.lastUsedAt.epochMilliseconds >=
        PAT_LAST_USED_RESOLUTION_MS
    ) {
      await markUsed(tenantId, row.id);
    }
    const granted = parseScopeNames(row.scopes);
    return {
      id: row.userId,
      tenantId,
      roles: live.roles,
      pat: {
        tokenId: row.id,
        scopes: granted,
        allowedQns: expandScopes(scopes, granted),
        kind: row.kind === "mcp" ? "mcp" : "api",
      },
    };
  };
}
