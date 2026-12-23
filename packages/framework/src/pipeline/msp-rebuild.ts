import type { MultiStreamProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { isEncryptionUnavailable } from "../crypto/index.ts";
import type { DbConnection, DbTx } from "../db/connection.ts";
import {
  markConsumerRebuildFailed,
  resetConsumerForMspRebuild,
  selectConsumerForUpdate,
  selectEventIdHorizonWithMissingRanges,
  selectSnapshotXmax,
  updateConsumerRebuildCursor,
} from "../db/queries/event-consumer.ts";
import { selectEventsForMultiStreamRebuild } from "../db/queries/projection-rebuild.ts";
import { executeRawQueryRead } from "../db/queries/raw-sql.ts";
import { assertRebuildableRowLevelSecurity } from "../db/queries/rebuild-rls-guard.ts";
import {
  assertLiveColumnsMatchMeta,
  assertReplayWroteOnlyShadow,
  buildShadowTable,
  captureLiveRelationWriteCounts,
  ensureRebuildSchema,
  rebuildMetaOrThrow,
  swapShadowIntoLive,
} from "../db/queries/shadow-swap.ts";
import { coerceRow, runInSavepoint } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { withoutStatementTimeout } from "../db/statement-timeout.ts";
import { extractTableInfo } from "../db/table-info.ts";
import { withExecutorManagedWrites } from "../db/tenant-db.ts";
import type { AppContext, Registry, TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import type { EventMetadata } from "../event-store/event-store.ts";
import { eventsTable, type StoredEvent, upcastStoredEvent } from "../event-store/index.ts";
import {
  createRebuildDeadLetterTable,
  recordRebuildDeadLetters,
  type SkippedApply,
} from "../event-store/rebuild-dead-letter.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { emitProjectionRebuild } from "../observability/standard-metrics.ts";
import type { Meter } from "../observability/types/metric.ts";
import { SHARED_INSTANCE_SENTINEL } from "./event-consumer-state.ts";
import { createCrossTenantApplyReporter, runInCrossTenantTarget } from "./msp-cross-tenant.ts";
import {
  capPendingGapsBelowCursor,
  mergeContiguousGapRanges,
  subtractSortedIdsFromRanges,
} from "./pending-gap-ranges.ts";
import { REBUILD_BATCH_SIZE, type RebuildResult } from "./projection-rebuild.ts";
import { createRebuildCtx } from "./rebuild-ctx.ts";

// Rebuild a multi-stream projection (MSP) from the event log. Symmetric to
// `rebuildProjection` for single-stream projections — same single-TX online
// shadow-swap (build in a private schema, replay, swap into public; the live
// table is never locked during replay, see db/queries/shadow-swap) — but wired
// against the dispatcher's consumer state row (cursor, not projection-state).
// MSPs are async-live and cursor-driven; rebuild resets the cursor to 0 and
// rematerializes the projection table in chronological event order.
//
// Why separate from rebuildProjection:
//   - MSP apply signature includes a 3rd ctx arg (MultiStreamApplyContext
//     for saga follow-ups). Rebuild passes a RESTRICTED ctx that allows
//     loadAggregate but rejects appendEvent — the events a saga would emit
//     already live in the log, replaying them would be a double-write.
//   - Event selection is type-only (no aggregateType filter). MSPs subscribe
//     by event-type; source aggregate is irrelevant.
//   - State lives in kumiko_event_consumers (cursor row for the dispatcher),
//     not in kumiko_projections.
//
// Side-effect-only MSPs (no `table`) cannot be rebuilt. Replaying would
// re-invoke the side-effect (webhook, notification, external sync) and
// produce duplicates by design. The function rejects up-front with a
// pointer at the consumer skip/restart ops surface.
//
// During the rebuild TX:
//   - FOR UPDATE lock on the consumer row blocks concurrent live passes
//     (SKIP LOCKED from the dispatcher backs off silently).
//   - Build the shadow table; replay events matching apply-keys into it in
//     keyset batches of REBUILD_BATCH_SIZE (one transaction, so memory stays
//     bounded by one batch) via apply(event, tx, ctx) with search_path
//     pointed at the shadow schema.
//   - Advance cursor to last processed event id, status=idle.
//   - Swap the shadow into public (brief ACCESS EXCLUSIVE, not the replay).
//
// Handoff to the live dispatcher: the replay horizon (MAX(id) at the time
// selectEventIdHorizonWithMissingRanges ran) plus the id gaps open below it in
// that same snapshot are read up front and the replay is bounded to
// `id <= horizon`. A transaction holding a lower id can still be in-flight
// during replay — its row is invisible here and, once committed, would sit
// below the cursor with no live-dispatcher gap tracking to ever revisit it.
// Seeding pending_gaps closes that: ids actually read during replay are
// carved out (delivered here, so a live pass must never redeliver them), and
// whatever survives is capped below the written cursor — the live dispatcher
// owns everything from `id > cursor` onward on its own. Those surviving
// ranges are the shape of the snapshot taken before the replay, but their
// xmax is read after the replay — a later xmax can only delay when the live
// dispatcher burns the gap, never make it burn a still-in-flight range early.
//
// Failure: outer catch writes status="dead" + lastError so ops sees the
// failure after the TX rolled back. Use restartConsumer to clear dead.
//
// PRECONDITION (online-rebuild data-safety): an MSP `apply` MUST write ONLY its
// own primary table. Replay runs with search_path pointed at the shadow schema,
// so writes to the primary table land in the shadow — but a write to ANY OTHER
// table (e.g. a saga side-effect on a second read-model) falls through to
// `public`, i.e. the LIVE table, and runs concurrently with the live pipeline's
// incremental applies to that same table → double-write corruption. apply is an
// opaque callback, so the rule is enforced after the replay: the rebuild
// aborts if pg_stat_xact_user_tables shows a write outside the shadow schema
// (assertReplayWroteOnlyShadow). See db/queries/shadow-swap.ts "Boundary".

type MspRebuildEventRow = {
  id: bigint;
  aggregateId: string;
  aggregateType: string;
  tenantId: TenantId;
  version: number;
  type: string;
  eventVersion: number;
  payload: Record<string, unknown>;
  metadata: EventMetadata;
  createdAt: Temporal.Instant;
  createdBy: string;
};

export type MspRebuildDeps = {
  readonly db: DbConnection;
  readonly registry: Registry;
  // Optional framework meter; emits kumiko_projection_rebuild_* with a
  // projection=<mspName> label (same metric namespace as single-stream —
  // one rebuild series per projection, regardless of flavor).
  readonly meter?: Meter;
  // Where a crossTenant projection's foreign events are logged and audited, like in live delivery.
  readonly log?: AppContext["log"];
  readonly escapeHatchAuditSink?: AppContext["_escapeHatchAuditSink"];
  // Test-hook — independent of `meter`, fires on success only.
  readonly onMetrics?: (result: RebuildResult) => void;
  // Default true. The rebuild TX rolls back completely (cursor reset included),
  // so the live consumer is intact; an automatic background rebuild passes false
  // to not park it as dead and logs the failure itself.
  readonly markDeadOnFailure?: boolean;
  // Checked per batch and per replayed event: the replay holds one tx and the consumer-row
  // FOR UPDATE lock, so a shutdown must abort (rolling everything back)
  // instead of blocking the live dispatcher until the pod is killed.
  readonly signal?: AbortSignal;
};

export function rebuildMultiStreamProjection(
  mspName: string,
  deps: MspRebuildDeps,
): Promise<RebuildResult> {
  return withoutStatementTimeout(deps.db, (db) =>
    runInSystemRowLevelSecurityScope(
      "multi-stream projection rebuild replays events of all tenants",
      () => replayMultiStreamProjectionIntoShadow(mspName, { ...deps, db }),
    ),
  );
}

function createRebuildForeignEventReporter(
  msp: MultiStreamProjectionDefinition,
  deps: MspRebuildDeps,
): ((eventTenantId: TenantId) => void) | undefined {
  if (!msp.crossTenant) return undefined;
  return createCrossTenantApplyReporter(msp.name, msp.crossTenant, {
    ...(deps.meter && { meter: deps.meter }),
    ...(deps.log && { log: deps.log }),
    ...(deps.escapeHatchAuditSink && { _escapeHatchAuditSink: deps.escapeHatchAuditSink }),
  });
}

type MspApplyFn = MultiStreamProjectionDefinition["apply"][string];

function inCrossTenantTargetOf(
  msp: MultiStreamProjectionDefinition,
  apply: MspApplyFn,
): MspApplyFn {
  const { crossTenant } = msp;
  if (!crossTenant) return apply;
  return (event, runner, ctx) =>
    runInCrossTenantTarget(crossTenant, () => apply(event, runner, ctx));
}

// One rebuild; the three counters are filled by the replay.
type RebuildRun = {
  readonly mspName: string;
  readonly msp: MultiStreamProjectionDefinition;
  readonly meta: ReturnType<typeof rebuildMetaOrThrow>;
  readonly deps: MspRebuildDeps;
  readonly skipApplyErrors: boolean;
  readonly reportForeignEvent: ((eventTenantId: TenantId) => void) | undefined;
  eventsProcessed: number;
  lastProcessedEventId: bigint;
  readonly skipped: SkippedApply[];
};

// Replays all subscribed events up to `horizon` into the shadow table, in keyset batches.
// Returns the seeded gaps minus every id read here.
async function replayEventsIntoShadow(
  tx: DbTx,
  run: RebuildRun,
  { horizon, gaps }: Awaited<ReturnType<typeof selectEventIdHorizonWithMissingRanges>>,
) {
  const { msp, deps } = run;
  const subscribedTypes = Object.keys(msp.apply);
  if (subscribedTypes.length === 0) return gaps;

  const eventsInfo = extractTableInfo(eventsTable);
  const upcasters = deps.registry.getEventUpcasters();
  const applyTx = withExecutorManagedWrites(tx);

  const replayRow = async (row: MspRebuildEventRow): Promise<void> => {
    deps.signal?.throwIfAborted();
    const raw: StoredEvent = {
      id: String(row.id),
      aggregateId: row.aggregateId,
      aggregateType: row.aggregateType,
      tenantId: row.tenantId,
      version: row.version,
      type: row.type,
      eventVersion: row.eventVersion,
      payload: row.payload,
      metadata: row.metadata,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
    };
    const storedEvent = await upcastStoredEvent(raw, upcasters, {
      db: tx,
      tenantId: row.tenantId,
    });
    const declaredApply = msp.apply[row.type];
    if (!declaredApply) return;
    const applyFn = inCrossTenantTargetOf(msp, declaredApply);
    const applyOn = async (runner: typeof applyTx): Promise<void> => {
      const rebuildCtx = createRebuildCtx(deps.registry, runner, row.tenantId);
      await applyFn(storedEvent, runner, rebuildCtx);
    };
    if (run.skipApplyErrors) {
      // Driver-native savepoint: a throwing SQL statement would otherwise poison the rebuild tx
      // (25P02) AND make the driver reject the whole begin() even after a caught error. Apply +
      // ctx run on the savepoint-scoped handle.
      try {
        await runInSavepoint(applyTx, applyOn);
        run.reportForeignEvent?.(row.tenantId);
      } catch (e) {
        // Transient KMS outage, not a property of the event: abort instead of quarantining.
        if (isEncryptionUnavailable(e)) throw e;
        run.skipped.push({ event: storedEvent, error: e });
      }
    } else {
      await applyOn(applyTx);
      run.reportForeignEvent?.(row.tenantId);
    }
    run.eventsProcessed++;
    run.lastProcessedEventId = row.id;
  };

  let remainingGaps = gaps;
  let afterId = 0n;
  let batch: MspRebuildEventRow[];
  do {
    deps.signal?.throwIfAborted();
    // Events past `horizon` are the live dispatcher's to deliver via `id > cursor` — bounding
    // the replay here is what keeps the two paths from ever double-applying the same event.
    batch = (
      await selectEventsForMultiStreamRebuild(
        tx,
        subscribedTypes,
        afterId,
        horizon,
        REBUILD_BATCH_SIZE,
      )
    ).map((raw) => coerceRow<MspRebuildEventRow>(raw, eventsInfo));
    for (const row of batch) await replayRow(row);
    remainingGaps = subtractSortedIdsFromRanges(
      remainingGaps,
      batch.map((row) => row.id),
    );
    afterId = batch.at(-1)?.id ?? afterId;
  } while (batch.length === REBUILD_BATCH_SIZE);
  return remainingGaps;
}

async function rebuildInTransaction(tx: DbTx, run: RebuildRun): Promise<void> {
  const { mspName, meta } = run;
  // Same as projection-rebuild: a runner that kept the server pool's statement_timeout must not
  // cut the full scans; transaction-local.
  await executeRawQueryRead(tx, "SELECT set_config('statement_timeout', '0', true)", []);
  await assertRebuildableRowLevelSecurity(tx, meta);
  await resetConsumerForMspRebuild(tx, mspName, SHARED_INSTANCE_SENTINEL);
  await selectConsumerForUpdate(tx, mspName, SHARED_INSTANCE_SENTINEL);

  const snapshot = await selectEventIdHorizonWithMissingRanges(tx);

  await assertLiveColumnsMatchMeta(tx, meta, mspName);
  await buildShadowTable(tx, meta);
  const liveWritesBefore = await captureLiveRelationWriteCounts(tx);

  const remainingGaps = await replayEventsIntoShadow(tx, run, snapshot);

  await assertReplayWroteOnlyShadow(tx, liveWritesBefore, mspName);

  if (run.skipped.length > 0) {
    await recordRebuildDeadLetters(tx, mspName, run.skipped);
  }
  // Every id read by the replay is already carved out of `remainingGaps` — a live pass must never
  // redeliver it. Anything surviving is capped below the written cursor: a gap at or above it is
  // the live dispatcher's own `id > cursor` territory. No events replayed (cursor stays 0) means
  // no gap can sit below it either.
  const cappedGaps = capPendingGapsBelowCursor(remainingGaps, run.lastProcessedEventId);
  const postReplayXmax = cappedGaps.length > 0 ? await selectSnapshotXmax(tx) : null;
  const pendingGaps = mergeContiguousGapRanges(
    postReplayXmax === null
      ? cappedGaps
      : cappedGaps.map((gap) => ({ ...gap, xmax: postReplayXmax })),
  );
  await updateConsumerRebuildCursor(
    tx,
    mspName,
    SHARED_INSTANCE_SENTINEL,
    run.lastProcessedEventId,
    pendingGaps,
  );
  await swapShadowIntoLive(tx, meta.tableName);
}

async function replayMultiStreamProjectionIntoShadow(
  mspName: string,
  deps: MspRebuildDeps,
): Promise<RebuildResult> {
  const { db, registry } = deps;
  const msp = registry.getAllMultiStreamProjections().get(mspName);
  if (!msp) {
    throw new InternalError({
      message: `MultiStreamProjection "${mspName}" is not registered. Known: ${
        [...registry.getAllMultiStreamProjections().keys()].join(", ") || "(none)"
      }`,
    });
  }
  const reportForeignEvent = createRebuildForeignEventReporter(msp, deps);
  if (!msp.table) {
    throw new InternalError({
      message: `MultiStreamProjection "${mspName}" has no backing table — it is a pure side-effect consumer (webhooks, notifications, external sync). Rebuild would re-invoke those side-effects by replaying the log. For poison events use bun kumiko consumer skip / restart; there is no analogous "rebuild" concept for side-effect sinks.`,
    });
  }

  const meta = rebuildMetaOrThrow(msp.table, mspName);

  // Declared per-projection (MspErrorMode): the rebuild policy falls back to
  // continuous when omitted — previously declared but never honored here.
  const skipApplyErrors =
    (msp.errorMode?.rebuild ?? msp.errorMode?.continuous)?.skipApplyErrors === true;

  const startedAt = Date.now();
  const run: RebuildRun = {
    mspName,
    msp,
    meta,
    deps,
    skipApplyErrors,
    reportForeignEvent,
    eventsProcessed: 0,
    lastProcessedEventId: 0n,
    skipped: [],
  };

  try {
    await ensureRebuildSchema(db);
    // Outside the rebuild tx, like the schema: idempotent DDL colliding
    // inside the tx would roll the whole replay back.
    if (skipApplyErrors) await createRebuildDeadLetterTable(db);
    await db.begin((tx: DbTx) => rebuildInTransaction(tx, run));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (deps.markDeadOnFailure !== false) {
      await markConsumerRebuildFailed(db, mspName, SHARED_INSTANCE_SENTINEL, message);
    }
    if (deps.meter) {
      emitProjectionRebuild(
        deps.meter,
        { projection: mspName, success: false },
        (Date.now() - startedAt) / 1000,
        0,
      );
    }
    throw e;
  }

  const { eventsProcessed, lastProcessedEventId, skipped } = run;
  const result: RebuildResult = {
    projection: mspName,
    eventsProcessed,
    eventsSkipped: skipped.length,
    lastProcessedEventId,
    durationMs: Date.now() - startedAt,
    // countColumnDrift is single-table (public.<t> vs kumiko_rebuild.<t>) and
    // not wired into the multi-stream rebuild path — MSPs don't run the
    // implicit-projection ghost-row guard either. The scope is single-table.
    columnDriftCount: 0,
  };
  if (deps.meter) {
    emitProjectionRebuild(
      deps.meter,
      { projection: mspName, success: true },
      result.durationMs / 1000,
      eventsProcessed,
      result.eventsSkipped,
    );
  }
  if (result.eventsSkipped > 0) {
    createFallbackLogger("kumiko:msp-rebuild").warn(
      `multi-stream projection "${mspName}": ${result.eventsSkipped} event(s) quarantined into kumiko_rebuild_dead_letters`,
      { projection: mspName, eventsSkipped: result.eventsSkipped },
    );
  }
  deps.onMetrics?.(result);
  return result;
}
