/// <reference types="temporal-polyfill/global" preserve="true" />
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { isEncryptionUnavailable } from "../crypto/index.ts";
import type { DbConnection, DbTx } from "../db/connection.ts";
import type { EntityTableMeta } from "../db/entity-table-meta.ts";
import { executorManagedEntitySourceOf } from "../db/executor-managed-tables.ts";
import {
  countSubscribedEvents,
  finalizeProjectionRebuild,
  markProjectionRebuildFailed,
  markProjectionRebuilding,
  selectEventsForProjectionRebuildBatch,
} from "../db/queries/projection-rebuild.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { assertRebuildableRowLevelSecurity } from "../db/queries/rebuild-rls-guard.ts";
import {
  alignShadowRowVersionsWithStreams,
  assertLiveColumnsMatchMeta,
  assertNoBlindIndexLoss,
  assertNoUnreachableLiveRows,
  assertReplayWroteOnlyShadow,
  buildShadowTable,
  type ColumnDriftResult,
  captureLiveRelationWriteCounts,
  countColumnDrift,
  ensureRebuildSchema,
  fenceLiveTable,
  rebuildMetaOrThrow,
  swapShadowIntoLive,
} from "../db/queries/shadow-swap.ts";
import { coerceRow, runInSavepoint, selectMany } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { withoutStatementTimeout } from "../db/statement-timeout.ts";
import { extractTableInfo } from "../db/table-info.ts";
import { tableNameOf } from "../db/table-introspection.ts";
import { withExecutorManagedWrites } from "../db/tenant-db.ts";
import type { Registry, TenantId } from "../engine/types/index.ts";
import { eventsTable, getEventsHighWaterMark, upcastStoredEvent } from "../event-store/index.ts";
import {
  createRebuildDeadLetterTable,
  recordRebuildDeadLetters,
  type SkippedApply,
} from "../event-store/rebuild-dead-letter.ts";
import { toStoredEvent } from "../event-store/row-to-stored-event.ts";
import { inEventStreamScope } from "../event-store/stream-scope.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import {
  emitProjectionRebuild,
  emitProjectionRebuildRereplay,
} from "../observability/standard-metrics.ts";
import type { Meter } from "../observability/types/metric.ts";
import { projectionStateTable } from "./projection-state.ts";

const log = createFallbackLogger("kumiko:projection-rebuild");

// Events replayed per catch-up batch. Each batch is a fresh READ COMMITTED
// SELECT, so a batch shorter than this means the currently-committed tail is
// drained.
export const REBUILD_BATCH_SIZE = 1000;

// Cap on UNLOCKED catch-up batches before forcing the cutover fence. Bounds the
// lock-free phase under sustained writes that never momentarily quiesce; the
// fenced final drain then always terminates (no new event can commit once the
// live table is held ACCESS EXCLUSIVE).
const MAX_UNLOCKED_BATCHES = 10_000;

const DEFAULT_FENCE_LOCK_TIMEOUT_MS = 5_000;

// Rebuild a projection from the event log — online, via a shadow swap with a
// live-tail catch-up.
//
// Mechanics:
//   1. Lock the projection's state row (INSERT … ON CONFLICT DO UPDATE takes
//      a row lock held to commit). Concurrent rebuilds of the same projection
//      — including across pods — block here instead of racing.
//   2. Mark status = "rebuilding".
//   3. Build a shadow table in a private schema (see db/queries/shadow-swap),
//      with search_path pointed there so apply-writes land in the shadow.
//   4. Unlocked catch-up: replay events in chronological batches into the
//      shadow until a short batch signals the currently-committed tail. Single-
//      stream projections apply SYNCHRONOUSLY in the appending tx, so live
//      writers keep updating public.<table> meanwhile; READ COMMITTED makes
//      each fresh batch see their newly-committed events.
//   5. Fence: take ACCESS EXCLUSIVE on the live table (bounded by lock_timeout),
//      then drain the final delta. Once fenced, no new event can commit, so the
//      shadow ends up reflecting every event the live table reflects — the
//      writes that land DURING the replay are no longer lost.
//   6. Store the last processed event-id + mark status = "idle".
//   7. Swap: DROP the live table + ALTER the shadow into public.
//
// All of that runs in ONE transaction. If apply (or the fence's lock_timeout)
// throws partway through, Postgres rolls back everything — the shadow is
// discarded, the live table was never touched (the swap is the last step),
// status is recorded "failed" via the outer catch with lastError. A
// partial/empty projection is never observable from THIS rebuild. A recreate
// migration (DROP + CREATE of the live table) is a separate, earlier step: the
// table stays empty from that migration until this rebuild swaps in the shadow.
//
// Cutover semantics: the fence blocks concurrent synchronous applies for the
// final-drain + swap window only (not the whole replay). A live write blocked
// THROUGH the swap is one atomic append+apply tx; whichever way Postgres
// resolves the dropped-OID reference, the event INSERT and the projection row
// commit or roll back together (no event ⟺ no row). See the cutover test for
// the empirically-pinned behavior.
//
// Boundaries:
//   - Not multi-pod zero-downtime on its own: during a rolling deploy, old pods
//     still running cannot read the new shape after the swap. End-to-end ZD
//     also needs app-author expand/contract discipline (see the plan doc).
//   - The shadow is rebuilt from EntityTableMeta, so an index hand-added in a
//     migration but absent from meta is not reconstructed.
//   - Requires CREATE privilege to provision the shared rebuild schema.
//   - id-order != commit-order (bigserial assigns ids pre-commit), so a
//     cross-aggregate write can COMMIT an event id BELOW the cursor after the
//     unlocked drain already passed it. Caught under the fence: a count
//     re-check against the (now final) event set detects the shortfall and
//     re-replays the full log into a fresh shadow.

export type RebuildResult = {
  readonly projection: string;
  // Events consumed from the log — includes quarantined ones (the cursor
  // advanced past them).
  readonly eventsProcessed: number;
  // Poison events quarantined into kumiko_rebuild_dead_letters this run.
  // Always 0 unless quarantine mode was active.
  readonly eventsSkipped: number;
  readonly lastProcessedEventId: bigint;
  readonly durationMs: number;
  // Live rows whose columns differ from the freshly-replayed shadow (bidx
  // columns excluded — see countColumnDrift). Non-blocking: the swap
  // proceeds regardless. 0 when no drift was found or the check was skipped.
  readonly columnDriftCount: number;
  // Likely cause when drift was found, or why the check was skipped (table has no `id` column).
  readonly columnDriftNote?: string | undefined;
};

type RebuildDeps = {
  readonly db: DbConnection;
  readonly registry: Registry;
  // Optional framework meter. When provided, the runner emits the two
  // projection-rebuild metrics (duration histogram + events counter) on both
  // success and failure paths — the Prometheus-facing surface. CLI callers
  // can leave it undefined and rely on stdout feedback.
  readonly meter?: Meter;
  // Lightweight observation callback for tests that want to assert the
  // RebuildResult without spinning up a full meter. Independent of `meter`.
  readonly onMetrics?: (result: RebuildResult) => void;
  // Cancellation. Checked before each event-apply. The transaction is
  // rolled back on abort — a partial rebuild is never observable. Useful
  // when an HTTP-triggered rebuild needs to honour client disconnect, or
  // when a CLI/Job wraps the rebuild in its own AbortController for ops
  // timeout enforcement.
  readonly signal?: AbortSignal;
  // Cutover fence lock_timeout (ms). The final catch-up takes ACCESS EXCLUSIVE
  // on the live table; if a long-running writer holds it past this, the rebuild
  // fails loud instead of hanging. Defaults to DEFAULT_FENCE_LOCK_TIMEOUT_MS.
  readonly fenceLockTimeoutMs?: number;
  // Apply-error policy for THIS run. Default strict: the first throwing
  // apply aborts the rebuild (tx rollback, status "failed") — a poison
  // event makes the projection permanently un-rebuildable.
  // skipApplyErrors: true confines every apply to a savepoint; a throwing
  // apply is rolled back, recorded into kumiko_rebuild_dead_letters and
  // skipped, and the rebuild completes without its effect. Opt-in for
  // operators unblocking a pinned rebuild — the projection then knowingly
  // misses the quarantined events until they are repaired and replayed.
  readonly errorPolicy?: { readonly skipApplyErrors?: boolean };
  // Test-only seam: fires once after the unlocked bulk drain and before the
  // cutover fence. Lets a concurrency test inject a committed write into the
  // replay window deterministically. The `__test_` prefix marks it test-only:
  // a slow callback here delays the cutover fence acquisition, widening the
  // window in which concurrent writers can still commit below the cursor.
  readonly __test_onBeforeFence?: () => void | Promise<void>;
  // Test-only seam: fires each time the shadow table is (re)built. The
  // recompute is idempotent on final values, so only a call-count seam like
  // this can prove it didn't fire on a clean, non-concurrent rebuild.
  readonly __test_onBuildShadowTable?: () => void;
};

const TENANT_COLUMN_SUFFIX = ".tenant_id";

function sampledRowIds(drift: ColumnDriftResult): Set<string> {
  return new Set(drift.sample.map((s) => s.slice(0, s.lastIndexOf("."))));
}

export function columnDriftLikelyCause(drift: ColumnDriftResult, multiSource = false): string {
  // A stream-tenant move (boot backfill) changes the stream's tenant, so the replayed row differs only in tenant_id.
  // A truncated or empty sample proves nothing about the rows outside it.
  const onlyTenantColumn =
    drift.sample.length > 0 &&
    sampledRowIds(drift).size === drift.rowCount &&
    drift.sample.every((s) => s.endsWith(TENANT_COLUMN_SUFFIX));
  if (onlyTenantColumn) {
    return "Expected cause: a stream-tenant move by the boot backfill (the replay carries the new stream tenant).";
  }
  const base =
    "Likely cause: a legacy direct-write predating the row's event history (#494), or a sensitive custom field pending #972.";
  const ordering = multiSource
    ? " Or several source streams write the same column: live they applied in commit order, the replay applies them in event-id order."
    : "";
  return `${base}${ordering} Investigate if unexpected.`;
}

// Non-blocking counterpart: reports column-level drift (bidx excluded)
// without aborting — see countColumnDrift for why this isn't fail-hard.
// It joins live and shadow on "id", so tables without one are skipped, visibly.
async function reportColumnDrift(
  tx: DbTx,
  projectionName: string,
  meta: EntityTableMeta,
  multiSource: boolean,
): Promise<{ readonly count: number; readonly note?: string }> {
  if (!meta.columns.some((c) => c.name === "id")) {
    const note = `column drift check skipped: "${meta.tableName}" has no id column to join live and shadow on`;
    log.info(`projection "${projectionName}": ${note}`);
    return { count: 0, note };
  }
  const drift = await countColumnDrift(tx, meta.tableName, meta);
  if (drift.rowCount === 0) return { count: 0 };
  const note = columnDriftLikelyCause(drift, multiSource);
  warnOnColumnDrift(projectionName, meta.tableName, drift, note);
  return { count: drift.rowCount, note };
}

// Ops-facing log line for countColumnDrift's result. No-op when clean.
function warnOnColumnDrift(
  projectionName: string,
  tableName: string,
  drift: ColumnDriftResult,
  likelyCause: string,
): void {
  // skip: no drift found — nothing to warn about
  if (drift.rowCount === 0) return;
  const sampledIds = sampledRowIds(drift);
  const countLabel =
    sampledIds.size < drift.rowCount
      ? `${drift.rowCount} (sample truncated)`
      : String(drift.rowCount);
  log.warn(
    `projection "${projectionName}": ${countLabel} live row(s) in "${tableName}" have ` +
      `column values that differ from the freshly-replayed shadow (sample: ${drift.sample.join(", ")}). ` +
      `Not blocking — replay wins on swap. ${likelyCause}`,
  );
}

export function rebuildProjection(
  projectionName: string,
  deps: RebuildDeps,
): Promise<RebuildResult> {
  return withoutStatementTimeout(deps.db, (db) =>
    runInSystemRowLevelSecurityScope("projection rebuild scans events of all tenants", () =>
      replayProjectionIntoShadow(projectionName, { ...deps, db }),
    ),
  );
}

// The entity table belongs to the implicit projection, which already merges the explicit
// applies. Rebuilding only the explicit projection would drop every row without a matching event.
function findOwningEntityProjection(
  registry: RebuildDeps["registry"],
  projection: ProjectionDefinition,
): ProjectionDefinition | undefined {
  const tableName = tableNameOf(projection.table);
  for (const candidate of registry.getAllProjections().values()) {
    if (candidate.isImplicit === true && tableNameOf(candidate.table) === tableName) {
      return candidate;
    }
  }
  return undefined;
}

async function replayProjectionIntoShadow(
  projectionName: string,
  deps: RebuildDeps,
): Promise<RebuildResult> {
  const { db, registry } = deps;
  const projection = registry.getAllProjections().get(projectionName);
  if (!projection) {
    throw new Error(
      `Projection "${projectionName}" is not registered. Known: ${
        [...registry.getAllProjections().keys()].join(", ") || "(none)"
      }`,
    );
  }

  if (projection.isImplicit !== true) {
    const owner = findOwningEntityProjection(registry, projection);
    if (owner) return replayProjectionIntoShadow(owner.name, deps);
  }

  const meta = rebuildMetaOrThrow(projection.table, projectionName);

  const sources = Array.isArray(projection.source) ? projection.source : [projection.source];
  const sourcesList = [...sources, ...(projection.extraSources ?? [])];
  const subscribedList = Object.keys(projection.apply);
  // Upcasters run at read time: older stored payloads get walked through the
  // registered r.eventMigration chain until their shape matches the current
  // event version.
  const upcasters = registry.getEventUpcasters();
  const eventsInfo = extractTableInfo(eventsTable);
  const fenceLockTimeoutMs = deps.fenceLockTimeoutMs ?? DEFAULT_FENCE_LOCK_TIMEOUT_MS;
  const startedAt = Date.now();
  let eventsProcessed = 0;
  let columnDriftCount = 0;
  let columnDriftNote: string | undefined;
  let lastProcessedEventId = 0n;
  const skipApplyErrors = deps.errorPolicy?.skipApplyErrors === true;
  // Quarantined events, collected in memory and written once after the
  // replay settles — the full-re-replay path would otherwise duplicate
  // the dead-letter rows.
  let skipped: SkippedApply[] = [];

  // One chronological batch of events after lastProcessedEventId, applied into
  // the shadow. Returns the batch size so the caller can detect the tail
  // (a short batch = no more currently-committed events).
  const drainBatch = async (tx: DbTx): Promise<number> => {
    const rawEvents = await selectEventsForProjectionRebuildBatch(
      tx,
      sourcesList,
      subscribedList,
      lastProcessedEventId,
      REBUILD_BATCH_SIZE,
    );
    const applyTx = withExecutorManagedWrites(tx);
    for (const r of rawEvents) {
      deps.signal?.throwIfAborted();
      const row = coerceRow<Parameters<typeof toStoredEvent>[0]>(r, eventsInfo);
      const streamTenantId = row.tenantId as TenantId; // @cast-boundary db-row
      const storedEvent = await upcastStoredEvent(toStoredEvent(row), upcasters, {
        db: tx,
        tenantId: streamTenantId,
      });
      const applyFn = projection.apply[row.type];
      // skip: apply-key validation ensures every subscribed type has a handler;
      //       defensive check against runtime-mutated registry
      if (!applyFn) continue;
      // Same tenant scope as the live path (projections-runner); an apply that reads without a
      // tenant filter would otherwise see every tenant here.
      await inEventStreamScope(streamTenantId, async () => {
        if (skipApplyErrors) {
          // Driver-native savepoint: a throwing SQL statement would otherwise
          // poison the rebuild tx (25P02) AND make the driver reject the whole
          // begin() even after a caught error. The apply runs on the
          // savepoint-scoped handle so its statements are confined.
          try {
            await runInSavepoint(applyTx, async (sp) => {
              await applyFn(storedEvent, sp, projection.table);
            });
          } catch (e) {
            // A KMS outage is transient and says nothing about the event: quarantining it would
            // bake an empty/partial row into the swap and a dead letter for a healthy event.
            if (isEncryptionUnavailable(e)) throw e;
            skipped.push({ event: storedEvent, error: e });
          }
        } else {
          await applyFn(storedEvent, applyTx, projection.table);
        }
      });
      eventsProcessed++;
      lastProcessedEventId = row.id;
    }
    return rawEvents.length;
  };

  try {
    await ensureRebuildSchema(db);
    // Outside the rebuild tx, like the schema: idempotent DDL colliding
    // inside the tx would roll the whole replay back.
    if (skipApplyErrors) await createRebuildDeadLetterTable(db);
    await db.begin(async (tx: DbTx) => {
      // A caller whose runner kept the server pool's statement_timeout (the rebuild job) must not
      // cut the full scans of a large rebuild; transaction-local, so it ends with this transaction.
      await executeRawQueryRead(tx, "SELECT set_config('statement_timeout', '0', true)", []);
      await assertRebuildableRowLevelSecurity(tx, meta);
      await markProjectionRebuilding(tx, projectionName);
      await assertLiveColumnsMatchMeta(tx, meta, projectionName);
      await buildShadowTable(tx, meta);
      deps.__test_onBuildShadowTable?.();
      const liveWritesBefore = await captureLiveRelationWriteCounts(tx);

      // A projection that subscribes to nothing has no events to replay and no
      // live writer touching its table — skip straight to swapping the empty
      // shadow (no fence needed).
      if (subscribedList.length > 0) {
        // Unlocked catch-up: drain batches until a short batch signals the
        // currently-committed tail. Live synchronous applies keep writing to
        // public.<table> meanwhile; READ COMMITTED makes each fresh batch see
        // their newly-committed events. Capped so sustained writes can't keep
        // the lock-free phase running forever.
        for (let batches = 0; batches < MAX_UNLOCKED_BATCHES; batches++) {
          if ((await drainBatch(tx)) < REBUILD_BATCH_SIZE) break;
        }

        // Test seam: inject a mid-replay committed write here to prove the
        // fenced final drain catches it instead of losing it at swap.
        await deps.__test_onBeforeFence?.();

        // Fence the live table, then drain the final delta. Once ACCESS
        // EXCLUSIVE is held no concurrent apply can commit a new event, so this
        // loop terminates and the shadow ends up reflecting every committed
        // event — closing the write-loss window for single-pod rebuilds.
        await fenceLiveTable(tx, meta.tableName, fenceLockTimeoutMs);
        while ((await drainBatch(tx)) === REBUILD_BATCH_SIZE) {
          // keep draining full batches; a short batch ends the loop
        }

        // Fenced → the subscribed-event set is final (every live apply blocks
        // on the live-table lock). If fewer events were applied than exist, a
        // lower-id event committed late during the unlocked phase and the
        // id-cursor leapt past it. Rebuild the shadow from scratch and
        // replay the whole log under the fence: a fresh shadow means no
        // double-apply (the rejected "re-drain into a populated shadow" hazard),
        // and the full-replay cost is paid only on this rare detected path.
        const expectedEvents = await countSubscribedEvents(tx, sourcesList, subscribedList);
        if (expectedEvents > BigInt(eventsProcessed)) {
          log.warn(
            `projection "${projectionName}": an event committed late below the cursor, replaying the whole log under the ACCESS EXCLUSIVE fence of "${meta.tableName}"`,
            {
              projection: projectionName,
              table: meta.tableName,
              expectedEvents: Number(expectedEvents),
              eventsProcessed,
            },
          );
          if (deps.meter) emitProjectionRebuildRereplay(deps.meter, projectionName);
          await buildShadowTable(tx, meta);
          deps.__test_onBuildShadowTable?.();
          lastProcessedEventId = 0n;
          eventsProcessed = 0;
          skipped = [];
          while ((await drainBatch(tx)) === REBUILD_BATCH_SIZE) {
            // re-replay the full log into the fresh shadow
          }
          // drainBatch increments eventsProcessed for every drained row
          // regardless of quarantine (skipApplyErrors), so this must hold
          // exactly under the fence — a mismatch means drainBatch silently
          // dropped a row instead of counting it, which the rest of this
          // function has no other way to detect.
          if (eventsProcessed < Number(expectedEvents)) {
            throw new Error(
              `projection-rebuild "${projectionName}": fenced re-replay processed ` +
                `${eventsProcessed} events but ${expectedEvents} were expected — drainBatch ` +
                "silently dropped rows instead of counting them.",
            );
          }
        }
      }

      if (projection.isImplicit === true) {
        await alignShadowRowVersionsWithStreams(
          tx,
          meta.tableName,
          sourcesList,
          executorManagedEntitySourceOf(projection.table)?.entity.systemStream === true,
        );
      }

      await assertReplayWroteOnlyShadow(tx, liveWritesBefore, projectionName);

      if (skipped.length > 0) {
        await recordRebuildDeadLetters(tx, projectionName, skipped);
      }
      // Guard the swap: abort if the process has no blind-index key configured
      // but the live table already has populated bidx columns — the rebuild
      // would otherwise silently null them out. Applies to every
      // projection, not just implicit ones: the shadow always gets a fresh
      // computeBlindIndexValues() pass regardless of projection kind.
      await assertNoBlindIndexLoss(tx, meta.tableName, meta, projectionName);
      // Guard the swap: abort if the live table holds a row no event can
      // reconstruct (ghost — direct-inserted without a .created event),
      // which the swap would silently drop. Implicit projections only.
      if (projection.isImplicit === true) {
        await assertNoUnreachableLiveRows(
          tx,
          projectionName,
          meta.tableName,
          sourcesList,
          projection.extraSourceRowIds,
        );
      }
      const driftReport = await reportColumnDrift(tx, projectionName, meta, sourcesList.length > 1);
      columnDriftCount = driftReport.count;
      columnDriftNote = driftReport.note;
      await finalizeProjectionRebuild(tx, projectionName, lastProcessedEventId);
      await swapShadowIntoLive(tx, meta.tableName);
    });
  } catch (e) {
    // Outer catch: TX has been rolled back by Postgres already. Record the
    // failure in a SEPARATE write so ops can see what happened.
    const message = e instanceof Error ? e.message : String(e);
    await markProjectionRebuildFailed(db, projectionName, message);
    // Failure metric: duration until throw, 0 events "delivered" (the replayed
    // rows were rolled back — counting them would overstate live delivery).
    // success=false label distinguishes these in Prom dashboards.
    if (deps.meter) {
      emitProjectionRebuild(
        deps.meter,
        { projection: projectionName, success: false },
        (Date.now() - startedAt) / 1000,
        0,
      );
    }
    throw e;
  }

  const result: RebuildResult = {
    projection: projectionName,
    eventsProcessed,
    eventsSkipped: skipped.length,
    lastProcessedEventId,
    durationMs: Date.now() - startedAt,
    columnDriftCount,
    columnDriftNote,
  };
  if (deps.meter) {
    emitProjectionRebuild(
      deps.meter,
      { projection: projectionName, success: true },
      result.durationMs / 1000,
      eventsProcessed,
      result.eventsSkipped,
    );
  }
  if (result.eventsSkipped > 0) {
    log.warn(
      `projection "${projectionName}": ${result.eventsSkipped} event(s) quarantined into kumiko_rebuild_dead_letters; the projection is missing their effect until they are fixed and replayed`,
      { projection: projectionName, eventsSkipped: result.eventsSkipped },
    );
  }
  deps.onMetrics?.(result);
  return result;
}

// Read-only status for one projection. Returns null if the projection was
// registered but never rebuilt (no row yet).
export async function getProjectionState(
  db: DbConnection,
  projectionName: string,
): Promise<{
  readonly name: string;
  readonly status: string;
  readonly lastProcessedEventId: bigint;
  readonly lastRebuildAt: Temporal.Instant | null;
  readonly lastError: string | null;
  readonly updatedAt: Temporal.Instant;
} | null> {
  type Row = {
    readonly name: string;
    readonly status: string;
    readonly lastProcessedEventId: bigint;
    readonly lastRebuildAt: Temporal.Instant | null;
    readonly lastError: string | null;
    readonly updatedAt: Temporal.Instant;
  };
  const [row] = await selectMany<Row>(db, projectionStateTable, { name: projectionName });
  if (!row) return null;
  return {
    name: row.name,
    status: row.status,
    lastProcessedEventId: row.lastProcessedEventId,
    lastRebuildAt: row.lastRebuildAt,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
  };
}

// List every registered single-stream projection with its current state (if any),
// implicit entity projections (`<feature>:projection:<entity>-entity`) included: an
// r.projection on an entity table rebuilds through the implicit one, so its name is the
// rebuild target an operator needs. The registry is the source of truth for which
// projections exist; the state table holds per-projection rebuild info and may be sparse.
export async function listProjectionsWithState(
  db: DbConnection,
  registry: Registry,
): Promise<
  ReadonlyArray<{
    readonly name: string;
    readonly sources: readonly string[];
    readonly status: string;
    readonly lastProcessedEventId: bigint;
    readonly lastRebuildAt: Temporal.Instant | null;
    readonly lastError: string | null;
  }>
> {
  type StateRow = {
    name: string;
    status: string;
    lastProcessedEventId: bigint;
    lastRebuildAt: Temporal.Instant | null;
    lastError: string | null;
    updatedAt: Temporal.Instant;
  };
  const projections = registry.getAllProjections();
  const stateRows = await selectMany<StateRow>(db, projectionStateTable);
  const stateByName = new Map(stateRows.map((r) => [r.name, r]));

  return [...projections.values()].map((proj) => {
    const state = stateByName.get(proj.name);
    const sources = Array.isArray(proj.source) ? proj.source : [proj.source];
    return {
      name: proj.name,
      sources,
      status: state?.status ?? "never-rebuilt",
      lastProcessedEventId: state?.lastProcessedEventId ?? 0n,
      lastRebuildAt: state?.lastRebuildAt ?? null,
      lastError: state?.lastError ?? null,
    };
  });
}

export type ProjectionProgress = {
  readonly name: string;
  readonly sources: readonly string[];
  readonly status: string;
  readonly lastProcessedEventId: bigint;
  readonly lastRebuildAt: Temporal.Instant | null;
  readonly lastError: string | null;
  // Global MAX(events.id) at query time.
  readonly highWaterMark: bigint;
  // HWM - cursor. 0n when caught-up. Cannot be negative (that would mean
  // the projection is ahead of HWM = bug). Used by ops dashboards to
  // visualize projection lag.
  readonly lag: bigint;
};

// Extended variant of listProjectionsWithState that also returns HWM and lag
// per projection. One extra cheap MAX-aggregate query — no additional
// roundtrip per projection. Programmatic callers (e.g. a Prometheus gauge
// exporter) can map the result directly to a `kumiko_projection_lag{name}`
// gauge.
export async function getAllProjectionProgress(
  db: DbConnection,
  registry: Registry,
): Promise<readonly ProjectionProgress[]> {
  const [projections, highWaterMark] = await Promise.all([
    listProjectionsWithState(db, registry),
    getEventsHighWaterMark(db),
  ]);

  return projections.map((p) => ({
    ...p,
    highWaterMark,
    lag: highWaterMark - p.lastProcessedEventId,
  }));
}
