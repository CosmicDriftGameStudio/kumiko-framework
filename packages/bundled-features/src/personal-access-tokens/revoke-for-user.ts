import { type DbRunner, updateMany } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext, Registry } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { runInTransactionIfPool } from "../shared/index.ts";
import {
  appendRevokedEventsInHandler,
  type RevokedRow,
  revokeLiveTokensAsSystem,
} from "./revoked-token-events.ts";
import { apiTokenTable } from "./schema/api-token.ts";

// Cross-tenant revoke: password change and MFA state change are account-level security events.
// Called through the auth-foundation credentialRevoker (password change, MFA state change) and by crypto-shredding forget-subject; the runner is the caller's transaction or a pool.
export async function revokeAllPatTokensForUser(
  registry: Registry,
  db: DbRunner,
  userId: string,
): Promise<number> {
  return runInTransactionIfPool(db, (target) =>
    revokeLiveTokensAsSystem(
      registry,
      target,
      { userId },
      "personal-access-tokens revoke-for-user",
    ),
  );
}

// Handler-side revoke limited to the caller's tenant: a tenant admin acting on a member must not
// touch the member's tokens in other tenants. Update and event share the handler's transaction.
export async function revokePatTokensOfUserInTenant(
  ctx: Pick<HandlerContext, "db" | "events">,
  userId: string,
  tenantId: string,
): Promise<number> {
  const updated = await updateMany<RevokedRow>(
    ctx.db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant() },
    { userId, tenantId, revokedAt: null },
  );
  await appendRevokedEventsInHandler(ctx.events, updated);
  return updated.length;
}
