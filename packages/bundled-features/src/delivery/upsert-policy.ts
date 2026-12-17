import {
  createEventStoreExecutor,
  fetchOne,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantId, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import { notificationPoliciesTable, notificationPolicyEntity } from "./tables.ts";

const executor = createEventStoreExecutor(notificationPoliciesTable, notificationPolicyEntity, {
  entityName: "notification-policy",
});

type PolicyLookupRow = { readonly id: string; readonly version: number };

export type UpsertPolicyInput = {
  readonly tenantId: TenantId;
  readonly category: string;
  readonly channel: string;
  // null clears the default and keeps the row.
  readonly mode: DeliveryMode | null;
  readonly locked: boolean;
  readonly setByUserId: string | null;
};

function policyAggregateId(tenantId: TenantId, category: string, channel: string): string {
  return generateDeterministicId(
    "delivery:notification-policy",
    `${tenantId}|${category}|${channel}`,
  );
}

function lookup(db: TenantDb, input: UpsertPolicyInput): Promise<PolicyLookupRow | undefined> {
  return fetchOne<PolicyLookupRow>(db, notificationPoliciesTable, {
    tenantId: input.tenantId,
    category: input.category,
    channel: input.channel,
  });
}

function changesOf(input: UpsertPolicyInput) {
  return { mode: input.mode, locked: input.locked, setByUserId: input.setByUserId };
}

async function updateExisting(
  db: TenantDb,
  actor: SessionUser,
  existing: PolicyLookupRow,
  input: UpsertPolicyInput,
): Promise<WriteResult<UpsertPolicyInput>> {
  const result = await executor.update(
    { id: existing.id, version: existing.version, changes: changesOf(input) },
    actor,
    db,
  );
  return result.isSuccess ? { isSuccess: true, data: input } : result;
}

// Concurrent first writes collide on the deterministic aggregate id; the loser re-reads and updates.
export async function upsertPolicy(
  db: TenantDb,
  actor: SessionUser,
  input: UpsertPolicyInput,
): Promise<WriteResult<UpsertPolicyInput>> {
  const existing = await lookup(db, input);
  if (existing) return updateExisting(db, actor, existing, input);

  const created = await executor.create(
    {
      id: policyAggregateId(input.tenantId, input.category, input.channel),
      category: input.category,
      channel: input.channel,
      ...changesOf(input),
    },
    actor,
    db,
  );
  if (created.isSuccess) return { isSuccess: true, data: input };
  if (created.error.code !== VERSION_CONFLICT_CODE) return created;
  const afterRace = await lookup(db, input);
  return afterRace ? updateExisting(db, actor, afterRace, input) : created;
}
