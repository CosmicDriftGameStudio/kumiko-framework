import {
  type DbRunner,
  deleteMany,
  runnerCanBeginTransaction,
  transaction,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type HandlerContext,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantDataHookCtx,
  type TenantId,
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

type RevokedRow = { readonly id: string; readonly userId: string };

function tokenIdsByUser(rows: readonly RevokedRow[]): Map<string, string[]> {
  const byUser = new Map<string, string[]>();
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.id]);
  return byUser;
}

// Cross-user revoke for a tenant (destruction request). Update and pat-revoked events commit
// together like revokeAllPatTokensForUser, so an open SSE stream on a token ends with the revoke.
export async function revokeAllPatTokensForTenant(
  registry: Registry,
  db: DbRunner,
  tenantId: TenantId,
): Promise<number> {
  return runnerCanBeginTransaction(db)
    ? transaction(db, (tx) => revokeAndAppend(registry, tx, tenantId))
    : revokeAndAppend(registry, db, tenantId);
}

async function revokeAndAppend(
  registry: Registry,
  db: DbRunner,
  tenantId: TenantId,
): Promise<number> {
  const updated = await updateMany<RevokedRow>(
    db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant() },
    { tenantId, revokedAt: null },
  );
  for (const [userId, tokenIds] of tokenIdsByUser(updated)) {
    await appendDomainEventCore(
      {
        registry,
        db,
        tenantId: SYSTEM_TENANT_ID,
        userId,
        callSiteLabel: "personal-access-tokens revoke-for-tenant",
        callerFeature: PAT_FEATURE,
      },
      {
        aggregateId: generateId(),
        aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
        type: PAT_REVOKED_EVENT_QN,
        payload: { userId, tokenIds },
        expectedVersion: 0,
      },
    );
  }
  return updated.length;
}

// Handler-side variant for the tenant admin: update and events share the handler's transaction.
export async function revokeAllPatTokensOfTenantInHandler(
  ctx: Pick<HandlerContext, "db" | "events">,
  tenantId: TenantId,
  revokedBy: string,
): Promise<number> {
  const updated = await updateMany<RevokedRow>(
    ctx.db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant(), revokedBy },
    { tenantId, revokedAt: null },
  );
  for (const [userId, tokenIds] of tokenIdsByUser(updated)) {
    await ctx.events.unsafeAppend({
      aggregateId: generateId(),
      aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
      type: PAT_REVOKED_EVENT_QN,
      payload: patRevokedSchema.parse({ userId, tokenIds }),
      expectedVersion: 0,
    });
  }
  return updated.length;
}

// One token of the caller's tenant, whoever minted it. The tenant is part of the WHERE, so an id
// of another tenant matches nothing and answers like an unknown id.
export async function revokePatTokenOfTenantInHandler(
  ctx: Pick<HandlerContext, "db" | "events">,
  tenantId: TenantId,
  tokenId: string,
  revokedBy: string,
): Promise<boolean> {
  const updated = await updateMany<RevokedRow>(
    ctx.db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant(), revokedBy },
    { id: tokenId, tenantId, revokedAt: null },
  );
  for (const [userId, tokenIds] of tokenIdsByUser(updated)) {
    await ctx.events.unsafeAppend({
      aggregateId: generateId(),
      aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
      type: PAT_REVOKED_EVENT_QN,
      payload: patRevokedSchema.parse({ userId, tokenIds }),
      expectedVersion: 0,
    });
  }
  return updated.length > 0;
}

export async function apiTokenTenantDestroyHook(ctx: TenantDataHookCtx): Promise<void> {
  // skip: personal-access-tokens is optional for tenant-lifecycle, without it the table does not exist
  if (!ctx.registry.getFeature(PAT_FEATURE)) return;
  await deleteMany(ctx.db, apiTokenTable, { tenantId: ctx.tenantId });
}
