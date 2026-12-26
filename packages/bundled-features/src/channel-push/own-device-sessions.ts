import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext, SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { SessionHandlers, userSessionTable } from "../sessions/index.ts";
import { pushDeviceTable } from "./executor.ts";

export type OwnSession = { readonly id: string; readonly tenantId: TenantId };

// Every live session of the person in every tenant, read by their own userId only.
export function liveSessionsOf(db: TenantDb, userId: string): Promise<readonly OwnSession[]> {
  return selectMany<OwnSession>(db, userSessionTable, {
    userId,
    revokedAt: null,
    expiresAt: { gt: Temporal.Now.instant() },
  });
}

// A phone signed in to several administrations has one session per administration; they share the
// token hash of the device. Without a token hash the session stands alone.
export async function sessionIdsOfSamePhone(
  db: TenantDb,
  userId: string,
  sessionId: string,
): Promise<ReadonlySet<string>> {
  const [own] = await selectMany<{ tokenHash: string | null }>(db, pushDeviceTable, {
    userId,
    sessionId,
  });
  if (own?.tokenHash == null) return new Set([sessionId]);
  const sameToken = await selectMany<{ sessionId: string }>(db, pushDeviceTable, {
    userId,
    tokenHash: own.tokenHash,
  });
  return new Set([sessionId, ...sameToken.map((device) => device.sessionId)]);
}

// Revokes the person's own session in the tenant it belongs to, as the same person: the sessions
// feature checks ownership itself, so nothing here widens what a caller may revoke.
export async function revokeOwnSession(
  ctx: HandlerContext,
  user: SessionUser,
  session: OwnSession,
): Promise<WriteFailure | null> {
  const result = await ctx.dispatch.writeAs(
    session.tenantId === user.tenantId ? user : { ...user, tenantId: session.tenantId, roles: [] },
    SessionHandlers.revoke,
    { id: session.id, onlyThisSession: true },
  );
  return result.isSuccess ? null : result;
}
