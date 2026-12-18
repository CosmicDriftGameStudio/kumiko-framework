import {
  createEventStoreExecutor,
  type DbRunner,
  fetchOne,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  SYSTEM_TENANT_ID,
  type TenantId,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError, VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { systemTenantReadRunner } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { deliveryWithdrawalEntity, deliveryWithdrawalsTable } from "./tables.ts";

const executor = createEventStoreExecutor(deliveryWithdrawalsTable, deliveryWithdrawalEntity, {
  entityName: "delivery-withdrawal",
});

export const SUBJECT_KEY_MAX_LENGTH = 200;

// Subject keys of operator broadcasts. Their stop is one withdrawal on the system tenant that covers
// the message in every tenant; only the broadcasts feature may set or lift it.
export const BROADCAST_SUBJECT_PREFIX = "broadcast:";

const BROADCAST_NOTIFICATION_PREFIX = "broadcasts:notify:";

export function isBroadcastSubjectKey(subjectKey: string): boolean {
  return subjectKey.startsWith(BROADCAST_SUBJECT_PREFIX);
}

// The typed route does not tell who calls withdraw or notify, so the prefix is closed to every
// caller here and the broadcasts feature writes its own rows instead.
export function assertNotBroadcastSubjectKey(subjectKey: string | undefined): void {
  if (subjectKey === undefined || !isBroadcastSubjectKey(subjectKey)) return;
  throw new ValidationError({
    fields: [
      { path: "subjectKey", code: "invalid_value", i18nKey: "errors.validation.invalid_value" },
    ],
  });
}

export const subjectKeySchema = z.string().min(1).max(SUBJECT_KEY_MAX_LENGTH);

export function assertSubjectKey(notificationType: string, subjectKey: string | undefined): void {
  if (!notificationType.startsWith(BROADCAST_NOTIFICATION_PREFIX)) {
    assertNotBroadcastSubjectKey(subjectKey);
  }
  if (subjectKey === undefined || subjectKeySchema.safeParse(subjectKey).success) return;
  throw new ValidationError({
    fields: [
      { path: "subjectKey", code: "invalid_value", i18nKey: "errors.validation.invalid_value" },
    ],
  });
}

type WithdrawalRow = {
  readonly id: string;
  readonly version: number;
  readonly withdrawnAt: Temporal.Instant;
};

// One stream per (tenant, subjectKey) for good: a later withdrawal moves the time forward.
function withdrawalAggregateId(tenantId: TenantId, subjectKey: string): string {
  return generateDeterministicId("delivery:delivery-withdrawal", `${tenantId}|${subjectKey}`);
}

function lookup(db: TenantDb, tenantId: TenantId, subjectKey: string) {
  return fetchOne<WithdrawalRow>(db, deliveryWithdrawalsTable, { tenantId, subjectKey });
}

// A parallel withdrawal may have moved the row first. Newer or equal than ours already covers what was
// queued before us; otherwise one retry on the fresh version.
async function moveForward(
  db: TenantDb,
  tenantId: TenantId,
  existing: WithdrawalRow,
  subjectKey: string,
  withdrawnAt: Temporal.Instant,
): Promise<WriteResult<unknown>> {
  const moved = await executor.update(
    { id: existing.id, version: existing.version, changes: { withdrawnAt } },
    createSystemUser(tenantId),
    db,
  );
  if (moved.isSuccess || moved.error.code !== VERSION_CONFLICT_CODE) return moved;
  const fresh = await lookup(db, tenantId, subjectKey);
  if (!fresh) return moved;
  if (Temporal.Instant.compare(fresh.withdrawnAt, withdrawnAt) >= 0)
    return { isSuccess: true, data: {} };
  return executor.update(
    { id: fresh.id, version: fresh.version, changes: { withdrawnAt } },
    createSystemUser(tenantId),
    db,
  );
}

// Create-or-update on the deterministic id; the loser of a concurrent first write re-reads and updates.
export async function recordWithdrawal(
  db: TenantDb,
  tenantId: TenantId,
  subjectKey: string,
): Promise<WriteResult<unknown>> {
  const withdrawnAt = Temporal.Now.instant();
  const existing = await lookup(db, tenantId, subjectKey);
  if (existing) return moveForward(db, tenantId, existing, subjectKey, withdrawnAt);

  const created = await executor.create(
    { id: withdrawalAggregateId(tenantId, subjectKey), subjectKey, withdrawnAt },
    createSystemUser(tenantId),
    db,
  );
  if (created.isSuccess || created.error.code !== VERSION_CONFLICT_CODE) return created;
  const afterRace = await lookup(db, tenantId, subjectKey);
  return afterRace ? moveForward(db, tenantId, afterRace, subjectKey, withdrawnAt) : created;
}

// A withdrawal drops what was queued before it; a message queued afterwards for the same occasion goes out.
// A broadcast is also covered by the withdrawal its stop wrote on the system tenant.
export async function wasWithdrawn(
  db: DbRunner,
  tenantId: TenantId,
  subjectKey: string,
  queuedAtEpochMs: number,
): Promise<boolean> {
  const since = { gte: Temporal.Instant.fromEpochMilliseconds(queuedAtEpochMs) };
  const row = await fetchOne<WithdrawalRow>(db, deliveryWithdrawalsTable, {
    tenantId,
    subjectKey,
    withdrawnAt: since,
  });
  if (row !== undefined) return true;
  if (!isBroadcastSubjectKey(subjectKey)) return false;
  // No time comparison: the key names one round, and a resume uses a new key.
  const stopped = await fetchOne<WithdrawalRow>(
    systemTenantReadRunner(db),
    deliveryWithdrawalsTable,
    { tenantId: SYSTEM_TENANT_ID, subjectKey },
  );
  return stopped !== undefined;
}
