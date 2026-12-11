// sql now comes from native dialect

import type { DbConnection, DbRunner } from "../db/connection.ts";
import { instant, table as pgTable, sql, text, uniqueIndex, uuid } from "../db/dialect.ts";
import { markExecutorManagedTable } from "../db/executor-managed-tables.ts";
import {
  ensureEventStoreAppendOnlyGuard,
  withEsMaintenance,
} from "../db/queries/es-maintenance.ts";
import { selectArchivedAggregateIdsOf, upsertArchivedStream } from "../db/queries/event-store.ts";
import { deleteMany, fetchOne } from "../db/query.ts";
import { tableExists } from "../db/schema-inspection.ts";
import { ensureTableRowLevelSecurity, unsafePushTables } from "../db/table-push.ts";
import { withExecutorManagedWrites } from "../db/tenant-db.ts";
import type { TenantId } from "../engine/types/index.ts";

// Marten-aligned stream archival. Archived streams become read-only: fresh
// appendEvent on an archived aggregate throws, and loadAggregate returns
// an empty slice unless the caller passes { includeArchived: true }.
//
// Storage: sparse table — only ARCHIVED streams have a row. Active streams
// stay out of this table to keep the hot path free of extra writes. A
// tenant-scoped PK guards against cross-tenant reuse of aggregate IDs.

export const archivedStreamsTable = pgTable(
  "kumiko_archived_streams",
  {
    tenantId: uuid("tenant_id").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    archivedAt: instant("archived_at", { precision: 3 }).notNull().default(sql`now()`),
    archivedBy: text("archived_by").notNull(),
    reason: text("reason"),
  },
  (t) => ({
    pk: uniqueIndex("kumiko_archived_streams_pk").on(t.tenantId, t.aggregateId),
  }),
);
markExecutorManagedTable(archivedStreamsTable);

// guard:dup-ok — intentionale Parallele zu createSnapshotsTable; verschiedene Tabellen-Schemas by design
export async function createArchivedStreamsTable(db: DbConnection): Promise<void> {
  // skip: table already exists — idempotent boot + test-setup call
  if (await tableExists(db, "public.kumiko_archived_streams")) {
    await ensureTableRowLevelSecurity(db, archivedStreamsTable);
    await ensureEventStoreAppendOnlyGuard(db, "kumiko_archived_streams");
    return;
  }
  await unsafePushTables(db, { kumikoArchivedStreams: archivedStreamsTable });
  await ensureEventStoreAppendOnlyGuard(db, "kumiko_archived_streams");
}

export type ArchiveStreamArgs = {
  readonly tenantId: TenantId;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly archivedBy: string;
  readonly reason?: string;
};

// Mark a stream as archived. Idempotent — re-archiving (same tenant +
// aggregate) updates archivedAt/archivedBy to the latest call instead of
// failing. That matches Marten's "archive is a state, not an event" model.
export async function archiveStream(db: DbRunner, args: ArchiveStreamArgs): Promise<void> {
  await upsertArchivedStream(db, {
    tenantId: args.tenantId,
    aggregateId: args.aggregateId,
    aggregateType: args.aggregateType,
    archivedBy: args.archivedBy,
    reason: args.reason ?? null,
  });
}

// Cheap existence probe — issued in the hot read path, so keep the query to
// a single indexed lookup on the composite PK.
export async function isStreamArchived(
  db: DbRunner,
  tenantId: TenantId,
  aggregateId: string,
): Promise<boolean> {
  const row = await fetchOne(db, archivedStreamsTable, { tenantId, aggregateId });
  return row !== undefined;
}

// One query for a whole page of aggregates instead of one isStreamArchived probe each.
export async function selectArchivedAggregateIds(
  db: DbRunner,
  tenantId: TenantId,
  aggregateIds: readonly string[],
): Promise<ReadonlySet<string>> {
  return new Set(await selectArchivedAggregateIdsOf(db, tenantId, aggregateIds));
}

// Undo an archive — restores the stream to writable state. Ops tool. The
// historical archivedAt is lost; if auditing needs the archive-history,
// use domain events on the aggregate (e.g. "stream.archived" / "stream.
// restored") instead of relying on this row.
export async function restoreStream(
  db: DbRunner,
  tenantId: TenantId,
  aggregateId: string,
): Promise<void> {
  await withEsMaintenance(db, (tx) =>
    deleteMany(withExecutorManagedWrites(tx), archivedStreamsTable, { tenantId, aggregateId }),
  );
}
