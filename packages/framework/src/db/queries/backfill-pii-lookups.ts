import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { configuredEventPiiCatalog } from "../../crypto/event-pii.ts";
import type { KmsContext, LocalKeyKmsAdapter, SubjectId } from "../../crypto/kms-adapter.ts";
import type { DbRunner } from "../connection.ts";
import { resolveTableName } from "../entity-table-meta.ts";
import { entityEventName } from "../event-store-executor-context.ts";
import type { asRawClient } from "../query.ts";
import { tableExists } from "../schema-inspection.ts";
import { quoteIdent } from "../sql-identifier.ts";
import type { PiiBackfillBatchOptions, PiiBackfillScanCache } from "./backfill-pii.ts";
import { projectionRowToCamel } from "./backfill-pii-owner-resolution.ts";
import { toPostgresArrayLiteral } from "./postgres-array-literal.ts";

export type EventRow = {
  readonly id: bigint | string;
  readonly aggregate_id: string;
  readonly aggregate_type: string;
  readonly tenant_id: string;
  readonly type: string;
  readonly payload: Record<string, unknown>;
};

export type PiiEntityTarget = {
  readonly entity: EntityDefinition;
  readonly piiFields: readonly string[];
};

export type BackfillBatchScope = {
  readonly db: DbRunner;
  readonly raw: ReturnType<typeof asRawClient>;
  readonly options: PiiBackfillBatchOptions;
  readonly subjectKms: LocalKeyKmsAdapter;
  readonly kmsCtx: KmsContext;
  readonly scanCache: PiiBackfillScanCache;
  readonly entityTargets: ReadonlyMap<string, PiiEntityTarget>;
  readonly eventCatalog: ReturnType<typeof configuredEventPiiCatalog>;
};

export type ProjectionOwner = {
  // Undefined when the projection table has no tenant_id column.
  readonly tenantId: string | undefined;
  readonly fields: Record<string, unknown>;
};

export type StreamHistoryEvent = Pick<
  EventRow,
  "id" | "aggregate_id" | "tenant_id" | "type" | "payload"
>;

export async function isForgottenSubject(
  scope: BackfillBatchScope,
  subject: SubjectId,
  aggregateId: string,
): Promise<boolean> {
  const forgottenAggregates = await loadForgottenAggregates(scope);
  if (forgottenAggregates.has(aggregateId)) return true;
  if (subject.kind === "record" && subject.entity === "tenant") {
    return (await loadDestroyedTenants(scope)).has(subject.id);
  }
  return subject.kind === "user" && forgottenAggregates.has(subject.userId);
}

// Full-scan of the store — only paid once a plaintext field actually needs
// encrypting, so a catch-up run over already-encrypted events never runs it.
async function loadForgottenAggregates(scope: BackfillBatchScope): Promise<ReadonlySet<string>> {
  const { raw, scanCache } = scope;
  if (scanCache.forgottenAggregates) return scanCache.forgottenAggregates;
  // Pre-KMS forgets left no key tombstone — the *.forgotten event on the
  // stream is the only durable marker. aggregate_id doubles as the user id
  // for user-subject lookups.
  const forgottenRows = await raw.unsafe<{ aggregate_id: string }>(
    `SELECT DISTINCT "aggregate_id" FROM "kumiko_events" WHERE "type" LIKE '%.forgotten'`,
  );
  scanCache.forgottenAggregates = new Set(forgottenRows.map((r) => r.aggregate_id));
  return scanCache.forgottenAggregates;
}

// A tenant destroyed before its name was record-owned never had a record key
// to erase, and destroy tombstones the row instead of emitting *.forgotten —
// read_tenants.destroyed_at is the only durable marker.
async function loadDestroyedTenants(scope: BackfillBatchScope): Promise<ReadonlySet<string>> {
  const { raw, scanCache } = scope;
  if (scanCache.destroyedTenants) return scanCache.destroyedTenants;
  const rows = await raw.unsafe<{ id: string }>(
    `SELECT id::text AS id FROM read_tenants WHERE destroyed_at IS NOT NULL`,
  );
  scanCache.destroyedTenants = new Set(rows.map((r) => r.id));
  return scanCache.destroyedTenants;
}

// A later event that sets the field (`changes`, or the flat payload of a created event). An
// explicit null counts: it replaced the value this event carries, so that value is stale.
export async function aggregateHasNewerValueOfField(
  scope: BackfillBatchScope,
  event: EventRow,
  fieldName: string,
): Promise<boolean> {
  const rows = await scope.raw.unsafe<{ found: number }>(
    `SELECT 1 AS found FROM "kumiko_events"
        WHERE "aggregate_id" = $1 AND "tenant_id" = $2 AND "id" > $3::bigint
          AND (
            jsonb_exists("payload" -> 'changes', $4::text)
            OR ("payload" -> 'changes' IS NULL AND "payload" -> 'previous' IS NULL
                AND jsonb_exists("payload", $4::text))
          )
        LIMIT 1`,
    [event.aggregate_id, event.tenant_id, event.id, fieldName],
  );
  return rows.length > 0;
}

function aggregateIdsByType(rows: readonly EventRow[]): ReadonlyMap<string, readonly string[]> {
  return new Map(
    [...Map.groupBy(rows, (row) => row.aggregate_type)].map(([type, ofType]) => [
      type,
      [...new Set(ofType.map((row) => row.aggregate_id))],
    ]),
  );
}

export async function loadProjectionOwners(
  scope: BackfillBatchScope,
  rows: readonly EventRow[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, ProjectionOwner>>> {
  const byType = new Map<string, ReadonlyMap<string, ProjectionOwner>>();
  if (!scope.options.resolveOwnerFromProjection) return byType;

  const piiRows = rows.filter((row) => scope.entityTargets.has(row.aggregate_type));
  for (const [aggregateType, ids] of aggregateIdsByType(piiRows)) {
    const target = scope.entityTargets.get(aggregateType);
    if (!target) continue;
    const owners = await ownersFromProjectionTable(scope, aggregateType, target.entity, ids);
    const missingIds = ids.filter((id) => !owners.has(id));
    if (missingIds.length > 0) {
      await addOwnersFromDeleteEvents(scope, aggregateType, missingIds, owners);
    }
    byType.set(aggregateType, owners);
  }
  return byType;
}

async function ownersFromProjectionTable(
  { db, raw }: BackfillBatchScope,
  aggregateType: string,
  entity: EntityDefinition,
  ids: readonly string[],
): Promise<Map<string, ProjectionOwner>> {
  const tableName = resolveTableName(aggregateType, entity, undefined);
  const owners = new Map<string, ProjectionOwner>();
  // Existence check instead of catching undefined_table: a caught SQL error
  // aborts the surrounding transaction (25P02). Entity never mounted/rebuilt
  // → stage 3 still gets a chance; this batch just contributes no owners.
  if (!(await tableExists(db, `public.${tableName}`))) return owners;
  const projectionRows = await raw.unsafe<Record<string, unknown>>(
    `SELECT * FROM ${quoteIdent(tableName)} WHERE "id" = ANY($1::uuid[])`,
    [toPostgresArrayLiteral([...ids])],
  );
  for (const projectionRow of projectionRows) {
    const id = projectionRow["id"];
    if (typeof id !== "string") continue;
    const rowTenantId = projectionRow["tenant_id"];
    owners.set(id, {
      tenantId: typeof rowTenantId === "string" ? rowTenantId : undefined,
      fields: projectionRowToCamel(entity, projectionRow),
    });
  }
  return owners;
}

async function addOwnersFromDeleteEvents(
  { raw }: BackfillBatchScope,
  aggregateType: string,
  missingIds: readonly string[],
  owners: Map<string, ProjectionOwner>,
): Promise<void> {
  const deleteRows = await raw.unsafe<{
    aggregate_id: string;
    tenant_id: string | null;
    previous: unknown;
  }>(
    `SELECT DISTINCT ON ("aggregate_id") "aggregate_id", "tenant_id", "payload" -> 'previous' AS "previous" FROM "kumiko_events" WHERE "aggregate_type" = $1 AND "type" = $2 AND "aggregate_id" = ANY($3::uuid[]) ORDER BY "aggregate_id", "id" DESC`,
    [
      aggregateType,
      entityEventName(aggregateType, "deleted"),
      toPostgresArrayLiteral([...missingIds]),
    ],
  );
  for (const deleteRow of deleteRows) {
    if (!isPlainObject(deleteRow.previous)) continue;
    owners.set(deleteRow.aggregate_id, {
      tenantId: deleteRow.tenant_id ?? undefined,
      fields: deleteRow.previous,
    });
  }
}

export function streamHistoryKey(tenantId: string, aggregateId: string): string {
  return `${tenantId}:${aggregateId}`;
}

// The streams of the batch's update events, up to the batch's last event. An update's previous
// carries only the changed keys, so the owner of an older value must come from the stream folded
// up to that event; the projection row only knows today's owner.
export async function loadUpdatedStreamHistories(
  scope: BackfillBatchScope,
  rows: readonly EventRow[],
): Promise<ReadonlyMap<string, readonly StreamHistoryEvent[]>> {
  const updateRows = rows.filter(
    (row) => scope.entityTargets.has(row.aggregate_type) && isPlainObject(row.payload["changes"]),
  );
  const lastEventId = updateRows.reduce(
    (last, row) => (BigInt(row.id) > last ? BigInt(row.id) : last),
    0n,
  );
  const histories = new Map<string, StreamHistoryEvent[]>();
  for (const [aggregateType, ids] of aggregateIdsByType(updateRows)) {
    const events = await scope.raw.unsafe<StreamHistoryEvent>(
      `SELECT "id", "aggregate_id", "tenant_id", "type", "payload" FROM "kumiko_events" WHERE "aggregate_type" = $1 AND "aggregate_id" = ANY($2::uuid[]) AND "id" <= $3::bigint ORDER BY "id" ASC`,
      [aggregateType, toPostgresArrayLiteral([...ids]), String(lastEventId)],
    );
    for (const event of events) {
      const key = streamHistoryKey(event.tenant_id, event.aggregate_id);
      histories.getOrInsertComputed(key, () => []).push(event);
    }
  }
  return histories;
}
