import { type DbRunner, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type {
  HandlerContext,
  Registry,
  TenantDataHookCtx,
  TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { deleteTenantRowsIfFeatureMounted, runInTransactionIfPool } from "../shared/index.ts";
import {
  appendRevokedEventsInHandler,
  type RevokedRow,
  revokeLiveTokensAsSystem,
} from "./revoked-token-events.ts";
import { apiTokenTable } from "./schema/api-token.ts";
import { PAT_FEATURE } from "./web/constants.ts";

// Cross-user revoke for a tenant (destruction request). Update and pat-revoked events commit
// together like revokeAllPatTokensForUser, so an open SSE stream on a token ends with the revoke.
export async function revokeAllPatTokensForTenant(
  registry: Registry,
  db: DbRunner,
  tenantId: TenantId,
): Promise<number> {
  return runInTransactionIfPool(db, (target) =>
    revokeLiveTokensAsSystem(
      registry,
      target,
      { tenantId },
      "personal-access-tokens revoke-for-tenant",
    ),
  );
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
  await appendRevokedEventsInHandler(ctx.events, updated);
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
  await appendRevokedEventsInHandler(ctx.events, updated);
  return updated.length > 0;
}

export async function apiTokenTenantDestroyHook(ctx: TenantDataHookCtx): Promise<void> {
  await deleteTenantRowsIfFeatureMounted(ctx, PAT_FEATURE, apiTokenTable);
}
