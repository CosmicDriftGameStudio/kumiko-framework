import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import {
  runnerCanBeginTransaction,
  transaction,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type HandlerContext,
  type Registry,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { appendDomainEventCore } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  PAT_REVOKED_AGGREGATE_TYPE,
  PAT_REVOKED_EVENT_QN,
  patRevokedSchema,
} from "./pat-revoked-event.ts";
import { apiTokenTable } from "./schema/api-token.ts";
import { PAT_FEATURE } from "./web/constants.ts";

// Cross-tenant revoke: password change and MFA state change are account-level security events.
// Called through the auth-foundation credentialRevoker (password change, MFA state change) and by crypto-shredding forget-subject; the runner is the caller's transaction or a pool.
export async function revokeAllPatTokensForUser(
  registry: Registry,
  db: DbRunner,
  userId: string,
): Promise<number> {
  // Update and event commit together: otherwise a failed append leaves the
  // tokens revoked with no event, and a retry matches no live row.
  // A pool has begin(); a tx/savepoint handle does not and is already atomic.
  return runnerCanBeginTransaction(db)
    ? transaction(db, (tx) => revokeAndAppend(registry, tx, userId))
    : revokeAndAppend(registry, db, userId);
}

async function revokeAndAppend(registry: Registry, db: DbRunner, userId: string): Promise<number> {
  const updated = await updateMany<{ id: string }>(
    db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant() },
    { userId, revokedAt: null },
  );

  // Same reasoning as the sessions revoke append — this raw
  // callback has no dispatcher ctx to call unsafeAppendEvent from, so it
  // uses the low-level append() directly, anchored on SYSTEM_TENANT_ID like
  // sessions' cross-tenant writes. Without it, the access-invalidation
  // consumer never hears about a password-change/MFA-toggle/forget-subject
  // PAT revoke and any already-open SSE stream on those tokens survives it.
  if (updated.length > 0) {
    await appendDomainEventCore(
      {
        registry,
        db,
        tenantId: SYSTEM_TENANT_ID,
        userId,
        callSiteLabel: "personal-access-tokens revoke-for-user",
        callerFeature: PAT_FEATURE,
      },
      {
        aggregateId: generateId(),
        aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
        type: PAT_REVOKED_EVENT_QN,
        payload: { userId, tokenIds: updated.map((row) => row.id) },
        expectedVersion: 0,
      },
    );
  }

  return updated.length;
}

// Handler-side revoke limited to the caller's tenant: a tenant admin acting on a member must not
// touch the member's tokens in other tenants. Update and event share the handler's transaction.
export async function revokePatTokensOfUserInTenant(
  ctx: Pick<HandlerContext, "db" | "events">,
  userId: string,
  tenantId: string,
): Promise<number> {
  const updated = await updateMany<{ id: string }>(
    ctx.db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant() },
    { userId, tenantId, revokedAt: null },
  );
  if (updated.length > 0) {
    await ctx.events.unsafeAppend({
      aggregateId: generateId(),
      aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
      type: PAT_REVOKED_EVENT_QN,
      payload: patRevokedSchema.parse({ userId, tokenIds: updated.map((row) => row.id) }),
      expectedVersion: 0,
    });
  }
  return updated.length;
}
