import { type DbRunner, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type HandlerContext,
  type Registry,
  SYSTEM_TENANT_ID,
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

export type RevokedRow = { readonly id: string; readonly userId: string };

function tokenIdsByUser(rows: readonly RevokedRow[]): Map<string, string[]> {
  const byUser = new Map<string, string[]>();
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.id]);
  return byUser;
}

// One pat-revoked event per affected user; the access-invalidation consumer ends open SSE streams
// of those tokens on it. Callers append in the same unit as the revoking update.
export async function appendRevokedEventsInHandler(
  events: HandlerContext["events"],
  revoked: readonly RevokedRow[],
): Promise<void> {
  for (const [userId, tokenIds] of tokenIdsByUser(revoked)) {
    await events.unsafeAppend({
      aggregateId: generateId(),
      aggregateType: PAT_REVOKED_AGGREGATE_TYPE,
      type: PAT_REVOKED_EVENT_QN,
      payload: patRevokedSchema.parse({ userId, tokenIds }),
      expectedVersion: 0,
    });
  }
}

// For raw callbacks with no dispatcher ctx: appended directly, anchored on SYSTEM_TENANT_ID like
// the sessions' cross-tenant writes.
export async function appendRevokedEventsAsSystem(
  registry: Registry,
  db: DbRunner,
  revoked: readonly RevokedRow[],
  callSiteLabel: string,
): Promise<void> {
  for (const [userId, tokenIds] of tokenIdsByUser(revoked)) {
    await appendDomainEventCore(
      {
        registry,
        db,
        tenantId: SYSTEM_TENANT_ID,
        userId,
        callSiteLabel,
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
}

// Update and events run on one runner so a failed append cannot leave tokens revoked with no
// event (a retry would match no live row).
export async function revokeLiveTokensAsSystem(
  registry: Registry,
  db: DbRunner,
  scope: { readonly userId: string } | { readonly tenantId: TenantId },
  callSiteLabel: string,
): Promise<number> {
  const updated = await updateMany<RevokedRow>(
    db,
    apiTokenTable,
    { revokedAt: Temporal.Now.instant() },
    { ...scope, revokedAt: null },
  );
  await appendRevokedEventsAsSystem(registry, db, updated, callSiteLabel);
  return updated.length;
}
