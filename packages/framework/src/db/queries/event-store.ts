/// <reference types="temporal-polyfill/global" preserve="true" />

import type { DbRunner } from "@cosmicdrift/kumiko-types/db-connection";
import type { AnyDb } from "../query.ts";
import {
  asRawClient,
  runInNewTransaction,
  runnerCanBeginTransaction,
  unsafeReadRetrying,
} from "../query.ts";
import { toPostgresArrayLiteral } from "./postgres-array-literal.ts";

// Gap-finality (event-dispatcher pending_gaps) needs every holder of an
// event id to already have a *real* xact id by the time it inserts — Postgres
// assigns those lazily on first write, so a bare INSERT alone doesn't
// guarantee one exists yet for comparison against a later snapshot's
// xmin/xmax. pg_current_xact_id() forces the allocation.
export async function claimXactId(db: AnyDb): Promise<void> {
  await asRawClient(db).unsafe(`SELECT pg_current_xact_id()`);
}

// Outside a transaction every statement commits on its own, so claim, insert and
// notify would be three commits and the claimed xact id would be released before
// the insert's. A pool runner (has begin()) therefore gets one transaction around
// the whole write; inside a caller's tx or savepoint the caller's tx already is
// that unit.
export async function runAtomicEventWrite<T>(
  db: DbRunner,
  write: (runner: DbRunner) => Promise<T>,
): Promise<T> {
  if (!runnerCanBeginTransaction(db)) return write(db);
  return runInNewTransaction(db, (tx) => write(tx));
}

/** NOTIFY on commit — wakes LISTEN subscribers (event-dispatcher). */
export async function notifyPgChannel(db: AnyDb, channel: string): Promise<void> {
  await asRawClient(db).unsafe(`SELECT pg_notify($1, '')`, [channel]);
}

export type SubsequentEventInsertParams = {
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly tenantId: string;
  readonly newVersion: number;
  readonly type: string;
  readonly eventVersion: number;
  // Plain objects, NOT pre-stringified JSON: the driver encodes a JS string
  // bound to ::jsonb as a JSON string scalar (double-encoding) — every
  // version>1 event written between 2026-05-25 and this fix carried
  // payload/metadata as jsonb strings instead of objects.
  readonly payload: Record<string, unknown>;
  readonly metadata: Record<string, unknown>;
  readonly createdBy: string;
  readonly expectedVersion: number;
  // Seed back-dating only; undefined keeps the column default now().
  readonly createdAt?: string | undefined;
};

export type SubsequentEventInsertRow = {
  readonly id: string | bigint;
  readonly created_at: Date | string;
};

export type FirstEventInsertParams = Omit<SubsequentEventInsertParams, "expectedVersion">;

// ON CONFLICT on the version index only: a lost race returns no row instead of
// a 23505, which would abort the caller's transaction (25P02) and make the
// current stream version unreadable. The idempotency index still raises 23505.
export async function insertFirstEventRow(
  db: AnyDb,
  params: FirstEventInsertParams,
): Promise<SubsequentEventInsertRow | undefined> {
  const rows = await asRawClient(db).unsafe<SubsequentEventInsertRow>(
    `INSERT INTO "kumiko_events" (
       aggregate_id, aggregate_type, tenant_id, version,
       type, event_version, payload, metadata, created_by, created_at
     )
     VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6, $7::jsonb, $8::jsonb, $9,
             COALESCE($10::timestamptz, now()))
     ON CONFLICT (tenant_id, aggregate_id, version) DO NOTHING
     RETURNING id, created_at`,
    [
      params.aggregateId,
      params.aggregateType,
      params.tenantId,
      params.newVersion,
      params.type,
      params.eventVersion,
      params.payload,
      params.metadata,
      params.createdBy,
      params.createdAt ?? null,
    ],
  );
  return rows[0];
}

/** INSERT … SELECT … WHERE EXISTS predecessor — stays raw (typed builder can't express this). */
export async function insertSubsequentEventRow(
  db: AnyDb,
  params: SubsequentEventInsertParams,
): Promise<SubsequentEventInsertRow | undefined> {
  const rows = await asRawClient(db).unsafe<SubsequentEventInsertRow>(
    `INSERT INTO "kumiko_events" (
       aggregate_id, aggregate_type, tenant_id, version,
       type, event_version, payload, metadata, created_by, created_at
     )
     SELECT $1::uuid, $2, $3::uuid, $4,
            $5, $6, $7::jsonb,
            $8::jsonb, $9, COALESCE($11::timestamptz, now())
     WHERE EXISTS (
       SELECT 1 FROM "kumiko_events"
       WHERE aggregate_id = $1::uuid
         AND version = $10
         AND tenant_id = $3::uuid
     )
     ON CONFLICT (tenant_id, aggregate_id, version) DO NOTHING
     RETURNING id, created_at`,
    [
      params.aggregateId,
      params.aggregateType,
      params.tenantId,
      params.newVersion,
      params.type,
      params.eventVersion,
      params.payload,
      params.metadata,
      params.createdBy,
      params.expectedVersion,
      params.createdAt ?? null,
    ],
  );
  return rows[0];
}

export type EventBatchInsertRow = SubsequentEventInsertRow & { readonly aggregate_id: string };

// One statement and one optimistic check per stream for the whole batch; a lost race returns
// no row for that stream instead of a 23505. A single jsonb parameter keeps the statement
// clear of the 65535 bind-parameter limit.
export async function insertEventRowsBatch(
  db: AnyDb,
  rows: readonly Omit<SubsequentEventInsertParams, "createdAt">[],
): Promise<readonly EventBatchInsertRow[]> {
  const recordset = rows.map((row) => ({
    aggregate_id: row.aggregateId,
    aggregate_type: row.aggregateType,
    tenant_id: row.tenantId,
    version: row.newVersion,
    type: row.type,
    event_version: row.eventVersion,
    payload: row.payload,
    metadata: row.metadata,
    created_by: row.createdBy,
    expected_version: row.expectedVersion,
  }));
  return asRawClient(db).unsafe<EventBatchInsertRow>(
    `INSERT INTO "kumiko_events" (
       aggregate_id, aggregate_type, tenant_id, version,
       type, event_version, payload, metadata, created_by
     )
     SELECT u.aggregate_id, u.aggregate_type, u.tenant_id, u.version,
            u.type, u.event_version, u.payload, u.metadata, u.created_by
     FROM jsonb_to_recordset($1::jsonb -> 'rows') AS u(
       aggregate_id uuid, aggregate_type text, tenant_id uuid, version integer, type text,
       event_version integer, payload jsonb, metadata jsonb, created_by text,
       expected_version integer)
     WHERE u.expected_version = 0 OR EXISTS (
       SELECT 1 FROM "kumiko_events" e
       WHERE e.aggregate_id = u.aggregate_id
         AND e.version = u.expected_version
         AND e.tenant_id = u.tenant_id)
     ON CONFLICT (tenant_id, aggregate_id, version) DO NOTHING
     RETURNING id, created_at, aggregate_id`,
    // Wrapped in an object: a bare JS array param would hit the driver's array-type inference
    // (see toPostgresArrayLiteral), while an object binds to jsonb like payload above.
    [{ rows: recordset }],
  );
}

export async function selectStreamMaxVersion(
  db: AnyDb,
  aggregateId: string,
  tenantId: string,
): Promise<number> {
  const rows = await unsafeReadRetrying<{ v: number | null }>(
    db,
    `SELECT MAX("version") AS v FROM "kumiko_events" WHERE "aggregate_id" = $1 AND "tenant_id" = $2`,
    [aggregateId, tenantId],
  );
  return rows[0]?.v ?? 0;
}

export async function selectStreamMaxVersions(
  db: AnyDb,
  aggregateIds: readonly string[],
  tenantId: string,
): Promise<Map<string, number>> {
  if (aggregateIds.length === 0) return new Map();
  const rows = await unsafeReadRetrying<{ id: string; v: number | null }>(
    db,
    `SELECT "aggregate_id" AS id, MAX("version") AS v FROM "kumiko_events" WHERE "tenant_id" = $1 AND "aggregate_id" = ANY($2::uuid[]) GROUP BY "aggregate_id"`,
    [tenantId, toPostgresArrayLiteral(aggregateIds)],
  );
  return new Map(
    rows.flatMap((row): [string, number][] => (row.v === null ? [] : [[row.id, row.v]])),
  );
}

/** Raw driver rows of the matching events (columns as in kumiko_events), ordered by the global id. */
export async function selectEventRowsOfAggregatesByType(
  db: AnyDb,
  tenantId: string,
  aggregateIds: readonly string[],
  eventTypes: readonly string[],
): Promise<readonly Record<string, unknown>[]> {
  if (aggregateIds.length === 0 || eventTypes.length === 0) return [];
  return unsafeReadRetrying<Record<string, unknown>>(
    db,
    `SELECT * FROM "kumiko_events" WHERE "tenant_id" = $1 AND "aggregate_id" = ANY($2::uuid[]) AND "type" = ANY($3::text[]) ORDER BY "id" ASC`,
    [tenantId, toPostgresArrayLiteral(aggregateIds), toPostgresArrayLiteral(eventTypes)],
  );
}

/** Aggregate ids of the tenant that also carry events of another aggregate type: such ids share one version sequence. */
export async function selectAggregateIdsWithOtherTypes(
  db: AnyDb,
  tenantId: string,
  aggregateIds: readonly string[],
  aggregateType: string,
): Promise<readonly string[]> {
  if (aggregateIds.length === 0) return [];
  const rows = await unsafeReadRetrying<{ aggregate_id: string }>(
    db,
    `SELECT DISTINCT "aggregate_id" FROM "kumiko_events" WHERE "tenant_id" = $1 AND "aggregate_id" = ANY($2::uuid[]) AND "aggregate_type" <> $3`,
    [tenantId, toPostgresArrayLiteral(aggregateIds), aggregateType],
  );
  return rows.map((row) => row.aggregate_id);
}

export async function selectArchivedAggregateIdsOf(
  db: AnyDb,
  tenantId: string,
  aggregateIds: readonly string[],
): Promise<readonly string[]> {
  if (aggregateIds.length === 0) return [];
  const rows = await unsafeReadRetrying<{ aggregate_id: string }>(
    db,
    `SELECT "aggregate_id" FROM "kumiko_archived_streams" WHERE "tenant_id" = $1 AND "aggregate_id" = ANY($2::uuid[])`,
    [tenantId, toPostgresArrayLiteral(aggregateIds)],
  );
  return rows.map((row) => row.aggregate_id);
}

/** MAX(version) for one aggregate stream — no tenant filter (seed idempotency). */
export async function selectAggregateMaxVersion(db: AnyDb, aggregateId: string): Promise<number> {
  const rows = await unsafeReadRetrying<{ v: number | null }>(
    db,
    `SELECT MAX("version") AS v FROM "kumiko_events" WHERE "aggregate_id" = $1`,
    [aggregateId],
  );
  return rows[0]?.v ?? 0;
}

export async function selectEventsHighWaterMark(db: AnyDb): Promise<bigint> {
  const rows = await unsafeReadRetrying<{ max: bigint | string | number | null }>(
    db,
    `SELECT COALESCE(MAX("id"), 0)::bigint AS max FROM "kumiko_events"`,
    [],
  );
  return BigInt(rows[0]?.max ?? 0);
}

// created_at of the newest event at or below `eventId`; the cursor itself may sit on a gap or a pruned id.
export async function selectCreatedAtOfLatestEventUpTo(
  db: AnyDb,
  eventId: bigint,
): Promise<Date | string | null> {
  const rows = await unsafeReadRetrying<{ created_at: Date | string }>(
    db,
    `SELECT "created_at" FROM "kumiko_events" WHERE "id" <= $1 ORDER BY "id" DESC LIMIT 1`,
    [eventId],
  );
  return rows[0]?.created_at ?? null;
}

/** Head event id for lag metrics — alias for selectEventsHighWaterMark. */
export async function selectEventsHeadId(db: AnyDb): Promise<bigint> {
  return selectEventsHighWaterMark(db);
}

// A stream is only deleted whole: a partial prune drops the created event while later events stay,
// and a rebuild then loses the row. The limit counts streams so no batch cuts one.
export async function selectExpiredStreamEventIds(
  db: AnyDb,
  args: {
    aggregateTypes: readonly string[];
    aggregateIds?: readonly string[];
    cutoff: Temporal.Instant;
    streamLimit?: number;
  },
): Promise<bigint[]> {
  const params: unknown[] = [toPostgresArrayLiteral(args.aggregateTypes)];
  const bind = (value: unknown): string => `$${params.push(value)}`;
  const idFilter =
    args.aggregateIds === undefined
      ? ""
      : `AND s."aggregate_id" = ANY(${bind(toPostgresArrayLiteral(args.aggregateIds))}::uuid[])`;
  const cutoffPlaceholder = `${bind(args.cutoff.toString())}::timestamptz`;
  const limitClause = args.streamLimit === undefined ? "" : `LIMIT ${bind(args.streamLimit)}`;
  const rows = await unsafeReadRetrying<{ id: string | bigint }>(
    db,
    `SELECT e."id" FROM "kumiko_events" e
JOIN (
  SELECT s."tenant_id", s."aggregate_type", s."aggregate_id" FROM "kumiko_events" s
  WHERE s."aggregate_type" = ANY($1::text[]) ${idFilter}
  GROUP BY s."tenant_id", s."aggregate_type", s."aggregate_id"
  HAVING MAX(s."created_at") < ${cutoffPlaceholder}
  ORDER BY MIN(s."id")
  ${limitClause}
) expired ON expired."tenant_id" = e."tenant_id"
  AND expired."aggregate_type" = e."aggregate_type"
  AND expired."aggregate_id" = e."aggregate_id"
ORDER BY e."id"`,
    params,
  );
  return rows.map((row) => BigInt(row.id));
}

export async function selectNextEventIdAfter(db: AnyDb, afterId: bigint): Promise<bigint | null> {
  const rows = await unsafeReadRetrying<{ id: string | bigint }>(
    db,
    `SELECT "id" FROM "kumiko_events" WHERE "id" > $1 ORDER BY "id" ASC LIMIT 1`,
    [afterId],
  );
  const row = rows[0];
  return row ? BigInt(row.id) : null;
}

export type SaveSnapshotParams = {
  readonly aggregateId: string;
  readonly tenantId: string;
  readonly aggregateType: string;
  readonly version: number;
  // Plain object — see SubsequentEventInsertParams on why pre-stringified
  // JSON double-encodes under the driver's ::jsonb binding.
  readonly state: Record<string, unknown>;
  readonly snapshotVersion: number;
};

// kumiko_snapshots predates snapshot_version — idempotent heal for existing
// installs, run from the same ensure path as table creation.
export async function ensureSnapshotVersionColumn(db: AnyDb): Promise<void> {
  await asRawClient(db).unsafe(
    `ALTER TABLE "kumiko_snapshots" ADD COLUMN IF NOT EXISTS "snapshot_version" integer NOT NULL DEFAULT 1`,
  );
}

// The PK was (aggregate_id, version): two tenants may share an aggregate_id, so one tenant's
// snapshot overwrote or blocked the other's. Idempotent heal for installs with the old two-column PK;
// the lock serialises parallel pod boots, the lookup runs only after it is held.
export async function ensureSnapshotTenantPrimaryKey(db: AnyDb): Promise<void> {
  await asRawClient(db).unsafe(
    `DO $heal$
     DECLARE pk_name text;
     BEGIN
       PERFORM pg_advisory_xact_lock(hashtext('kumiko_snapshot_tenant_pk_heal'));
       SELECT conname INTO pk_name FROM pg_constraint
         WHERE conrelid = '"kumiko_snapshots"'::regclass AND contype = 'p' AND cardinality(conkey) = 2;
       IF pk_name IS NOT NULL THEN
         EXECUTE format('ALTER TABLE "kumiko_snapshots" DROP CONSTRAINT %I', pk_name);
         ALTER TABLE "kumiko_snapshots" ADD PRIMARY KEY ("tenant_id", "aggregate_id", "version");
       END IF;
     END
     $heal$`,
  );
}

export async function upsertSnapshot(db: AnyDb, params: SaveSnapshotParams): Promise<void> {
  await asRawClient(db).unsafe(
    `INSERT INTO "kumiko_snapshots"
       ("aggregate_id", "tenant_id", "aggregate_type", "version", "state", "snapshot_version")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT ("tenant_id", "aggregate_id", "version") DO UPDATE SET
       "state" = $5::jsonb,
       "aggregate_type" = $3,
       "snapshot_version" = $6,
       "created_at" = now()`,
    [
      params.aggregateId,
      params.tenantId,
      params.aggregateType,
      params.version,
      params.state,
      params.snapshotVersion,
    ],
  );
}

export type ArchiveStreamParams = {
  readonly tenantId: string;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly archivedBy: string;
  readonly reason: string | null;
};

export async function upsertArchivedStream(db: AnyDb, params: ArchiveStreamParams): Promise<void> {
  await asRawClient(db).unsafe(
    `INSERT INTO "kumiko_archived_streams"
       ("tenant_id", "aggregate_id", "aggregate_type", "archived_by", "reason")
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT ("tenant_id", "aggregate_id") DO UPDATE SET
       "archived_at" = now(),
       "archived_by" = $4,
       "aggregate_type" = $3,
       "reason" = $5`,
    [params.tenantId, params.aggregateId, params.aggregateType, params.archivedBy, params.reason],
  );
}

export type PendingIdRange = { readonly from: bigint; readonly to: bigint };

// The two bigint[] parameters that unnest() zips back into (from, to) rows.
function rangeBoundLiterals(ranges: readonly PendingIdRange[]): readonly [string, string] {
  return [
    toPostgresArrayLiteral(ranges.map((r) => r.from)),
    toPostgresArrayLiteral(ranges.map((r) => r.to)),
  ];
}

// Per-consumer turn fetch: the plain `id > cursor` window plus any ranges the
// consumer is still watching as pending gaps (ids invisible on an earlier
// turn that may have become visible since). Raw SQL — the typed builder's
// WhereObject is an AND of fields, it can't express this OR.
export async function selectPendingAndNewEventRows(
  db: AnyDb,
  cursor: bigint,
  pendingRanges: readonly PendingIdRange[],
  batchSize: number,
  pendingLimit: number,
): Promise<ReadonlyArray<Record<string, unknown>>> {
  if (pendingRanges.length === 0) {
    return unsafeReadRetrying(
      db,
      `SELECT * FROM "kumiko_events" WHERE "id" > $1 ORDER BY "id" ASC LIMIT $2`,
      [cursor, batchSize],
    );
  }
  return unsafeReadRetrying(
    db,
    // UNION ALL of two primary-key range scans: an `id > $1 OR EXISTS (…)`
    // predicate can't use the index and would seq-scan kumiko_events per turn.
    // Ranges sit below $1, so the branches never overlap. The pending branch is capped at $5
    // so ids a consumer keeps holding can never take the whole batch from newer events.
    `(SELECT p.* FROM (
       SELECT e.* FROM unnest($2::bigint[], $3::bigint[]) AS g(f, t)
         CROSS JOIN LATERAL (
           SELECT * FROM "kumiko_events" WHERE "id" BETWEEN g.f AND g.t ORDER BY "id" ASC LIMIT $5
         ) e
       ) p ORDER BY p."id" ASC LIMIT $5)
     UNION ALL
     (SELECT * FROM "kumiko_events" WHERE "id" > $1 ORDER BY "id" ASC LIMIT $4)
     ORDER BY "id" ASC LIMIT $4`,
    [cursor, ...rangeBoundLiterals(pendingRanges), batchSize, pendingLimit],
  );
}

// Tenants with an event inside a pending range above `aboveId`: the pending events a capped
// fetch left out, whose tenants must not see newer events before them.
export async function selectTenantIdsInRangesAbove(
  db: AnyDb,
  pendingRanges: readonly PendingIdRange[],
  aboveId: bigint,
): Promise<ReadonlySet<string>> {
  if (pendingRanges.length === 0) return new Set();
  const rows = await unsafeReadRetrying<{ tenant_id: string }>(
    db,
    `SELECT DISTINCT e."tenant_id" FROM unnest($1::bigint[], $2::bigint[]) AS g(f, t)
       CROSS JOIN LATERAL (
         SELECT "tenant_id" FROM "kumiko_events" WHERE "id" BETWEEN GREATEST(g.f, $3) AND g.t
       ) e`,
    [...rangeBoundLiterals(pendingRanges), aboveId + 1n],
  );
  return new Set(rows.map((row) => row.tenant_id));
}

// Smallest committed-and-visible id inside any pending range — lets
// skipPoisonEvent (event-dispatcher-admin.ts) tell a live poison apart from
// a still-invisible gap without pulling full rows.
export async function selectSmallestVisibleIdInRanges(
  db: AnyDb,
  pendingRanges: readonly PendingIdRange[],
): Promise<bigint | null> {
  if (pendingRanges.length === 0) return null;
  const rows = await unsafeReadRetrying<{ id: string | null }>(
    db,
    `SELECT MIN("id")::text AS id FROM "kumiko_events"
     WHERE EXISTS (
       SELECT 1 FROM unnest($1::bigint[], $2::bigint[]) AS g(f, t) WHERE "id" BETWEEN g.f AND g.t
     )`,
    [...rangeBoundLiterals(pendingRanges)],
  );
  const id = rows[0]?.id;
  return id === null || id === undefined ? null : BigInt(id);
}
