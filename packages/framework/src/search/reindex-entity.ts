// One-time backfill for entities that only got `searchable: true` after rows
// already existed. buildSearchDocument() only runs on the write path
// (createSearchEventConsumer, search-consumer.ts) — pre-existing rows never
// pass through it, so they stay unfindable until their next write. This
// re-derives a SearchDocument straight from the read-table row for every
// existing row and indexes it, same as a live write would.

import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DbRunner } from "../db/connection.ts";
import { resolveTableName } from "../db/entity-table-meta.ts";
import { selectConsumerForUpdate } from "../db/queries/event-consumer.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { runInNewTransaction, runnerCanBeginTransaction } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { quoteIdent } from "../db/sql-identifier.ts";
import { createTenantDb, type TenantDb } from "../db/tenant-db.ts";
import type { Registry, TenantId } from "../engine/types/index.ts";
import { SHARED_INSTANCE_SENTINEL } from "../pipeline/event-consumer-state.ts";
import { SEARCH_CONSUMER_NAME } from "../pipeline/search-consumer.ts";
import {
  buildSearchDocument,
  decryptSearchableSubjectFields,
  hasErasedSearchableSubjectField,
} from "../pipeline/search-document.ts";
import { toSnakeCase } from "../utils/case.ts";
import type { SearchAdapter, SearchDocument } from "./types.ts";

export type ReindexEntityFailure = {
  readonly entityId: string;
  readonly reason: string;
};

export type ReindexEntityResult = {
  readonly scannedRows: number;
  readonly indexedRows: number;
  // Only nonzero in a dry run — docs that would have been indexed. In a
  // real run indexedRows already counts these; wouldIndexRows stays 0.
  readonly wouldIndexRows: number;
  readonly failures: readonly ReindexEntityFailure[];
};

export type ReindexEntityOptions = {
  readonly batchSize?: number;
  // Scan + build docs, write nothing.
  readonly dryRun?: boolean;
  // Reindex only this row (e.g. to restore one document whose move was rolled back).
  readonly onlyEntityId?: string;
  // Runs after a batch was read and its documents built, before they are written. Lets a test
  // place a concurrent delete/update at exactly the point the reconcile pass exists for.
  readonly afterBatchRead?: () => Promise<void>;
  // Checked between batches and before each write, so a caller that gave up on the run (timeout)
  // does not leave it reading and writing in the background.
  readonly signal?: AbortSignal;
};

// Read-table state, forward-mapped from entity.fields (fieldName →
// toSnakeCase(fieldName)). SELECT * + forward-map instead of building an
// explicit column list: some field types (locatedTimestamp, money) emit
// companion columns under a different name — an explicit alias list breaks on
// those. Missing columns are just skipped, matching what a `.created` event payload would carry.
function rowToState(
  row: Record<string, unknown>,
  fieldNames: readonly string[],
): Record<string, unknown> {
  const state: Record<string, unknown> = {};
  for (const fieldName of fieldNames) {
    const column = toSnakeCase(fieldName);
    if (Object.hasOwn(row, column)) state[fieldName] = row[column];
  }
  return state;
}

// Server pools cap statement_timeout, and a batch scan over a large table can outlast it. The caller's
// runner (often a gated proxy around the pool) is used as is, so the cap is lifted per batch
// with a transaction-local set_config instead of moving the scan to an ungated sibling pool. A runner already inside a
// transaction keeps the caller's setting rather than leaking ours into its remaining statements.
async function readBatchWithoutStatementTimeout(
  db: DbRunner,
  sqlText: string,
  params: unknown[],
): Promise<readonly Record<string, unknown>[]> {
  if (!runnerCanBeginTransaction(db)) {
    return executeRawQueryRead<Record<string, unknown>>(db, sqlText, params);
  }
  return runInNewTransaction(db, async (tx) => {
    await executeRawQueryRead(tx, "SELECT set_config('statement_timeout', '0', true)", []);
    return executeRawQueryRead<Record<string, unknown>>(tx, sqlText, params);
  });
}

type ReindexRun = {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly searchAdapter: SearchAdapter;
  readonly tenantId: TenantId;
  readonly tenantDb: TenantDb;
  readonly entityName: string;
  readonly tableName: string;
  readonly fieldNames: readonly string[];
  readonly softDelete: boolean;
  readonly failures: ReindexEntityFailure[];
};

type IndexedDoc = { entityId: string; doc: SearchDocument };

// `pii + searchable` fields hold ciphertext on the read-table row — decrypt the same way the
// live write-path consumer does. An erased subject key doesn't throw, it swaps the value for
// PII_ERASED_SENTINEL (see decryptSearchableSubjectFields), so `erased` is checked AFTER decrypting.
async function decryptSearchState(run: ReindexRun, row: Record<string, unknown>) {
  const state = await decryptSearchableSubjectFields(
    run.entityName,
    rowToState(row, run.fieldNames),
    run.registry,
  );
  const erased = hasErasedSearchableSubjectField(run.entityName, state, run.registry);
  return { state, erased };
}

async function buildBatchDocs(
  run: ReindexRun,
  rows: readonly Record<string, unknown>[],
): Promise<{ readonly docs: readonly IndexedDoc[]; readonly erasedIds: readonly string[] }> {
  const docs: IndexedDoc[] = [];
  const erasedIds: string[] = [];
  for (const row of rows) {
    const entityId = String(row["id"]);
    try {
      const { state, erased } = await decryptSearchState(run, row);
      // Like the soft-delete filter of the scan: resurrecting a crypto-shredded row here would
      // undo purgeSearchDocumentsForSubject and make it findable again.
      if (erased) {
        erasedIds.push(entityId);
        continue;
      }
      const doc = await buildSearchDocument({
        registry: run.registry,
        db: run.tenantDb,
        entityName: run.entityName,
        entityId,
        state,
      });
      if (doc) docs.push({ entityId, doc });
    } catch (e) {
      run.failures.push({ entityId, reason: errorMessageOf(e) });
    }
  }
  return { docs, erasedIds };
}

// A crypto-shred changes no read-table column, so an unchanged version proves nothing about erasure.
// A field that cannot be decrypted (key service down) counts as erased: its text must not stay in the
// index on a guess. The failure asks for another run.
async function rowMustLeaveIndex(run: ReindexRun, row: Record<string, unknown>): Promise<boolean> {
  const stored = rowToState(row, run.fieldNames);
  const { state, erased } = await decryptSearchState(run, row);
  const unreadable = Object.keys(stored).find((name) => !Object.hasOwn(state, name));
  if (unreadable === undefined) return erased;
  const reason = `field "${unreadable}" could not be decrypted, its text left the index`;
  run.failures.push({ entityId: String(row["id"]), reason });
  return true;
}

async function writeBatchDocs(run: ReindexRun, docs: readonly IndexedDoc[]): Promise<number> {
  const { searchAdapter, tenantId, failures } = run;
  if (searchAdapter.indexBatch) {
    try {
      await searchAdapter.indexBatch(
        tenantId,
        docs.map((d) => d.doc),
      );
      return docs.length;
    } catch (e) {
      const reason = errorMessageOf(e);
      for (const { entityId } of docs) failures.push({ entityId, reason });
      return 0;
    }
  }
  let written = 0;
  for (const { entityId, doc } of docs) {
    try {
      await searchAdapter.index(tenantId, doc);
      written++;
    } catch (e) {
      failures.push({ entityId, reason: errorMessageOf(e) });
    }
  }
  return written;
}

async function removeFromIndex(run: ReindexRun, entityIds: readonly string[]): Promise<void> {
  const { searchAdapter, tenantId } = run;
  const items = entityIds.map((entityId) => ({ entityType: run.entityName, entityId }));
  if (items.length > 0 && searchAdapter.removeBatch) {
    await searchAdapter.removeBatch(tenantId, items);
  } else {
    for (const item of items) await searchAdapter.remove(tenantId, item.entityType, item.entityId);
  }
}

// An erasure purges the index, erases the key and commits, holding the search consumer's row all the
// while. Rows read again before that commit would still count as readable, and the document written
// after its purge would stay.
async function waitForRunningErasure({ db }: ReindexRun): Promise<void> {
  const awaitConsumerRow = (tx: DbRunner) =>
    selectConsumerForUpdate(tx, SEARCH_CONSUMER_NAME, SHARED_INSTANCE_SENTINEL);
  if (!runnerCanBeginTransaction(db)) {
    await awaitConsumerRow(db);
    return;
  }
  await runInNewTransaction(db, async (tx) => {
    // Giving up here would leave the written plaintext in the index.
    const noTimeouts =
      "SELECT set_config('statement_timeout', '0', true), set_config('lock_timeout', '0', true)";
    await executeRawQueryRead(tx, noTimeouts, []);
    await awaitConsumerRow(tx);
  });
}

// The live consumer keeps running while a reindex scans. A row deleted, purged or edited after
// its batch was read would otherwise leave stale text in the index, the one thing a delete or a
// subject purge must not leave behind. So the written ids are read again: rows that vanished,
// were soft-deleted or became erased leave the index, rows whose version moved are rewritten fresh.
async function reconcileBatch(
  run: ReindexRun,
  readRows: readonly Record<string, unknown>[],
  entityIds: readonly string[],
): Promise<void> {
  await waitForRunningErasure(run);
  const versionAtRead = new Map(readRows.map((row) => [String(row["id"]), row["version"]]));
  const ids = [...new Set(entityIds)];
  const placeholders = ids.map((_, i) => `$${i + 2}`).join(", ");
  const fresh = await readBatchWithoutStatementTimeout(
    run.db,
    `SELECT * FROM ${quoteIdent(run.tableName)}
        WHERE ${quoteIdent("tenant_id")} = $1 AND ${quoteIdent("id")} IN (${placeholders})`,
    [run.tenantId, ...ids],
  );
  const live = fresh.filter((row) => !(run.softDelete && row["is_deleted"] === true));
  const liveIds = new Set(live.map((row) => String(row["id"])));
  const changed = live.filter((row) => row["version"] !== versionAtRead.get(String(row["id"])));
  const { docs: rewritten } = await buildBatchDocs(run, changed);
  const rewrittenIds = new Set(rewritten.map((w) => w.entityId));
  const changedIds = new Set(changed.map((row) => String(row["id"])));
  const erasedIds = new Set<string>();
  for (const row of live) {
    const id = String(row["id"]);
    if (!changedIds.has(id) && (await rowMustLeaveIndex(run, row))) erasedIds.add(id);
  }

  const rewriteDropped = (id: string) => changedIds.has(id) && !rewrittenIds.has(id);
  await removeFromIndex(
    run,
    ids.filter((id) => !liveIds.has(id) || erasedIds.has(id) || rewriteDropped(id)),
  );
  if (rewritten.length === 0) return;
  await writeBatchDocs(run, rewritten);
  await reconcileBatch(run, changed, [...rewrittenIds]);
}

function searchableEntityOf(registry: Registry, entityName: string) {
  const entity = registry.getEntity(entityName);
  if (!entity) {
    throw new Error(`reindexEntity: unknown entity "${entityName}"`);
  }
  const searchableFields = registry.getSearchableFields(entityName);
  const extensions = registry.getSearchPayloadExtensions(entityName);
  if (searchableFields.length === 0 && extensions.length === 0) {
    throw new Error(
      `reindexEntity: entity "${entityName}" has no searchable fields and no search-payload ` +
        `extensions — nothing to index.`,
    );
  }
  return { entity, searchableFields };
}

// Keyset, not OFFSET: rows deleted or changed while the loop runs must not shift the window.
// Soft-deleted rows already left the live index (the .deleted consumer calls
// searchAdapter.remove()) — resurrecting them here would make erased entities findable again.
async function readNextBatch(
  run: ReindexRun,
  page: { readonly size: number; readonly afterId: unknown; readonly onlyEntityId?: string },
): Promise<readonly Record<string, unknown>[]> {
  const deletedFilter = run.softDelete ? `AND ${quoteIdent("is_deleted")} IS NOT TRUE` : "";
  const params: unknown[] = [run.tenantId, page.size];
  const extraFilters: string[] = [];
  if (page.afterId !== undefined) {
    params.push(page.afterId);
    extraFilters.push(`AND ${quoteIdent("id")} > $${params.length}`);
  }
  if (page.onlyEntityId !== undefined) {
    params.push(page.onlyEntityId);
    extraFilters.push(`AND ${quoteIdent("id")} = $${params.length}`);
  }
  return readBatchWithoutStatementTimeout(
    run.db,
    `SELECT * FROM ${quoteIdent(run.tableName)}
        WHERE ${quoteIdent("tenant_id")} = $1 ${deletedFilter} ${extraFilters.join(" ")}
        ORDER BY ${quoteIdent("id")} ASC
        LIMIT $2`,
    params,
  );
}

// Whether a searchable field lacks a read-table column depends only on the table's column set,
// so one row answers it: a dropped/never-migrated column fails fast with one clear error instead
// of one identical failures[] entry per scanned row.
function assertSearchableFieldsMapped(
  run: ReindexRun,
  sampleRow: Record<string, unknown>,
  searchableFields: readonly string[],
): void {
  const sampleState = rowToState(sampleRow, run.fieldNames);
  const unmappedField = searchableFields.find((fieldName) => !(fieldName in sampleState));
  if (unmappedField !== undefined) {
    throw new Error(
      `reindexEntity: searchable field "${unmappedField}" is not mappable from read-table ` +
        `column ${quoteIdent(run.tableName)} — likely a dropped/never-migrated column.`,
    );
  }
}

export async function reindexEntity(
  db: DbRunner,
  registry: Registry,
  searchAdapter: SearchAdapter,
  entityName: string,
  tenantId: TenantId,
  options: ReindexEntityOptions = {},
): Promise<ReindexEntityResult> {
  return runInSystemRowLevelSecurityScope(
    "search reindex reads entity rows of all tenants",
    async () => {
      const { entity, searchableFields } = searchableEntityOf(registry, entityName);
      const batchSize = options.batchSize ?? 500;
      const failures: ReindexEntityFailure[] = [];
      const result = { scannedRows: 0, indexedRows: 0, wouldIndexRows: 0, failures };
      const run: ReindexRun = {
        db,
        registry,
        searchAdapter,
        tenantId,
        tenantDb: createTenantDb({ db, tenantId }),
        entityName,
        tableName: resolveTableName(entityName, entity, undefined),
        fieldNames: Object.keys(entity.fields),
        softDelete: entity.softDelete === true,
        failures,
      };

      let lastId: unknown;
      for (;;) {
        options.signal?.throwIfAborted();
        const rows = await readNextBatch(run, {
          size: batchSize,
          afterId: lastId,
          ...(options.onlyEntityId !== undefined && { onlyEntityId: options.onlyEntityId }),
        });
        const [firstRow] = rows;
        if (firstRow === undefined) break;
        if (result.scannedRows === 0) assertSearchableFieldsMapped(run, firstRow, searchableFields);

        const { docs, erasedIds } = await buildBatchDocs(run, rows);
        result.scannedRows += rows.length;
        await options.afterBatchRead?.();
        options.signal?.throwIfAborted();

        if (options.dryRun) {
          result.wouldIndexRows += docs.length;
        } else {
          if (docs.length > 0) result.indexedRows += await writeBatchDocs(run, docs);
          // Erased rows too: an erasure that lost a race may have left their plaintext in the index.
          const seenIds = [...docs.map((d) => d.entityId), ...erasedIds];
          if (seenIds.length > 0) await reconcileBatch(run, rows, seenIds);
        }

        lastId = rows[rows.length - 1]?.["id"];
        if (rows.length < batchSize) break;
      }

      return result;
    },
  );
}
