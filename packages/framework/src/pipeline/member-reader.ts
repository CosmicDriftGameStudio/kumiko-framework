// ctx.dispatch.queryAsMember — reads a query handler as a stored tenant member. The
// resolved SessionUser never leaves this module.

import type { MemberReader } from "@cosmicdrift/kumiko-types/handlers";
import type { DbConnection, DbTx } from "../db/connection.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { buildSessionRoles } from "../engine/membership-roles.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import type { SessionUser } from "../engine/types/index.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/index.ts";
import { AccessDeniedError, FrameworkReasons, InternalError } from "../errors/index.ts";
import {
  type ActiveMembershipPolicy,
  resolveActiveMembershipFn,
  resolvePrincipalPlugin,
} from "./active-membership.ts";
import { resolveAuthClaimsFn } from "./auth-claims-context.ts";
import type { DispatchContext } from "./dispatch-context.ts";
import { resolveDbSource } from "./dispatch-context-helpers.ts";
import { executeQuery } from "./dispatch-query.ts";
import { isSystemIdentity } from "./system-identity-switch.ts";
import { runInTxSavepoint } from "./tx-savepoint.ts";
import { rootWriteOrigin } from "./write-origin.ts";

// Stricter than interactive sign-in: an unknown principal or a tenant
// mid-teardown must not resolve — there is no user-facing flow to recover.
export const BACKGROUND_READ_POLICY: ActiveMembershipPolicy = {
  allowPendingDestruction: false,
  allowUnknownPrincipal: false,
};

// Generic on purpose — details never carry which check failed, so a caller
// can't probe another user's membership state via the error shape.
function memberResolutionDenied(): AccessDeniedError {
  return new AccessDeniedError({
    message: "not permitted to read as this member",
    details: { reason: FrameworkReasons.memberResolutionDenied },
  });
}

// Inside a handler, membership/principal/lifecycle read through its tx — a second pool
// connection per in-flight handler could exhaust the pool; without tx they use the root connection.
async function resolveMember(
  ctx: DispatchContext,
  tenantId: TenantId,
  userId: string,
  tx: DbTx | undefined,
): Promise<SessionUser> {
  const membership = await resolveActiveMembershipFn(
    ctx,
    userId,
    tenantId,
    BACKGROUND_READ_POLICY,
    tx,
  );
  if (membership.kind === "rejected") throw memberResolutionDenied();

  const principalPlugin = resolvePrincipalPlugin(ctx.registry);
  const dbSource = resolveDbSource(ctx, tx);
  if (!dbSource) {
    throw new InternalError({
      message: "ctx.dispatch.queryAsMember requires a database connection — none is configured.",
    });
  }
  // The plugin only reads, which a tx supports like the root connection.
  const db = dbSource as DbConnection; // @cast-boundary db-operator

  // The user row lives on the system tenant, which a tenant scope no longer reads.
  // On a handler tx the profile read is confined to a savepoint so a failing statement cannot poison it.
  const profile = await runInSystemRowLevelSecurityScope(
    "member resolution reads the stored user profile, a system tenant row",
    () =>
      tx
        ? runInTxSavepoint(tx, (savepointTx) =>
            principalPlugin.resolveProfile(userId, { db: savepointTx }),
          )
        : principalPlugin.resolveProfile(userId, { db }),
  );
  if (!profile) throw memberResolutionDenied();

  // buildSessionRoles runs stripForbiddenMembershipRoles on the membership half (rebuild-resurrected roles).
  const roles = buildSessionRoles(profile.globalRoles, membership.membership.roles);
  const base: SessionUser = {
    id: userId,
    tenantId,
    roles,
    ...(profile.timezone !== undefined && { timezone: profile.timezone }),
    ...(profile.locale !== undefined && { locale: profile.locale }),
    origin: "member-resolution",
  };
  // Defense in depth: buildSessionRoles strips forbidden roles only from the
  // membership half, not globalRoles — a resolved principal must never be SYSTEM.
  if (isSystemIdentity(base)) throw memberResolutionDenied();

  const claims = await resolveAuthClaimsFn(ctx, base, tx);
  return Object.keys(claims).length > 0 ? { ...base, claims } : base;
}

// One reader per handler invocation (shared with its hooks) or job run; a
// nested dispatch builds its own reader with its own cache.
export function createMemberReaderFn(
  ctx: DispatchContext,
  tenantId: TenantId,
  tx?: DbTx,
): MemberReader {
  if (tenantId === SYSTEM_TENANT_ID) {
    throw new InternalError({
      message: "queryAsMember needs a tenant-scoped context — got SYSTEM_TENANT_ID.",
    });
  }

  // Only successful resolutions are cached — a rejected/failed resolution
  // deletes its own entry so a transient error can't poison the rest of the run.
  // No TTL: a membership revoked mid-run is only noticed by the next reader.
  const cache = new Map<string, Promise<SessionUser>>();

  function resolve(userId: string): Promise<SessionUser> {
    const cached = cache.get(userId);
    if (cached !== undefined) return cached;
    const pending = resolveMember(ctx, tenantId, userId, tx);
    cache.set(userId, pending);
    pending.catch(() => {
      cache.delete(userId);
    });
    return pending;
  }

  return async (userId, qn, payload) => {
    const user = await resolve(userId);
    // A resolved member is never anonymous and read-only, so it may start its own root.
    return executeQuery(ctx, qn, payload, user, rootWriteOrigin(ctx.registry, qn, user), tx);
  };
}
