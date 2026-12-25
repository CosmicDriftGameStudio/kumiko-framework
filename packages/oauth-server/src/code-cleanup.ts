import { deleteMany, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { endConnection } from "./connection-events.ts";
import {
  CODE_TOMBSTONE_RETENTION_HOURS,
  HOURS_PER_DAY,
  REVOKED_REFRESH_RETENTION_HOURS,
} from "./constants.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "./schema.ts";
import type { McpTokenPort, McpTokenRef, PortDispatch } from "./token-port.ts";

// Codes expire after `codeTtlSeconds`; the extra day keeps the tombstone of a used code long enough
// to catch a replay, then nothing of the exchange is left in the table.
export async function pruneExpiredCodes(db: TenantDb, now: Temporal.Instant): Promise<number> {
  return deleteMany(db, oauthCodeTable, {
    expiresAt: { lt: now.subtract({ hours: CODE_TOMBSTONE_RETENTION_HOURS }) },
  });
}

// The token feature deletes per tenant and user.
function tokensByOwner(refs: readonly McpTokenRef[]) {
  const owners = new Map<string, { tenantId: string; userId: string; tokenIds: Set<string> }>();
  for (const { tenantId, userId, tokenId } of refs) {
    const key = `${tenantId} ${userId}`;
    const owner = owners.get(key) ?? { tenantId, userId, tokenIds: new Set<string>() };
    owner.tokenIds.add(tokenId);
    owners.set(key, owner);
  }
  return [...owners.values()].map((owner) => ({ ...owner, tokenIds: [...owner.tokenIds] }));
}

// Every rotation adds a row, so rows of connections past their maximum lifetime, revoked rows and
// all rows of connections idle for `idleDays` are dropped, together with the revoked or expired
// access token rows they pointed to. The access token row itself is re-keyed in place on every
// rotation, so a living connection never accumulates token rows.
// Used rows of a living connection stay: they are how a replayed token is recognised.
export async function pruneEndedRefreshTokens(
  db: TenantDb,
  mcpTokens: McpTokenPort,
  dispatch: PortDispatch,
  now: Temporal.Instant,
  idleDays: number,
): Promise<number> {
  const pastLifetimeWhere = { connectionExpiresAt: { lt: now } };
  const revokedWhere = {
    revokedAt: { lt: now.subtract({ hours: REVOKED_REFRESH_RETENTION_HOURS }) },
  };
  const idleHeadWhere = {
    usedAt: null,
    revokedAt: null,
    lastUsedAt: { lt: now.subtract({ hours: idleDays * HOURS_PER_DAY }) },
  };
  const connectionsOf = async (where: Record<string, unknown>): Promise<McpTokenRef[]> =>
    (
      await selectMany(db, oauthRefreshTokenTable, where, {
        fields: ["patId", "userId", "tenantId"],
      })
    ).map((row) => ({
      tokenId: String(row["patId"]),
      userId: String(row["userId"]),
      tenantId: String(row["tenantId"]),
    }));
  const expired = await connectionsOf(pastLifetimeWhere);
  const idleHeads = await connectionsOf(idleHeadWhere);
  const idlePatIds = idleHeads.map((ref) => ref.tokenId);
  const dropped = [...expired, ...(await connectionsOf(revokedWhere)), ...idleHeads];
  // Expired last, so it wins for a connection that is both; ending is a no-op the second time.
  const ended = new Map<string, { ref: McpTokenRef; reason: "expired" | "inactive" }>();
  for (const ref of idleHeads) ended.set(ref.tokenId, { ref, reason: "inactive" });
  for (const ref of expired) ended.set(ref.tokenId, { ref, reason: "expired" });
  for (const { ref, reason } of ended.values()) {
    await endConnection(dispatch, createSystemUser(ref.tenantId), ref, reason);
  }
  for (const owned of tokensByOwner(dropped)) await mcpTokens.deleteEnded(dispatch, owned);
  const pastLifetime = await deleteMany(db, oauthRefreshTokenTable, pastLifetimeWhere);
  const revoked = await deleteMany(db, oauthRefreshTokenTable, revokedWhere);
  const idle =
    idlePatIds.length === 0
      ? 0
      : await deleteMany(db, oauthRefreshTokenTable, { patId: { in: idlePatIds } });
  return pastLifetime + revoked + idle;
}
