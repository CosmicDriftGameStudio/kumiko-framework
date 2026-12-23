/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DbRunner, TenantDb, WhereObject } from "@cosmicdrift/kumiko-framework/db";
import {
  createEventStoreExecutor,
  fetchOne,
  selectMany,
  tryWithSessionAdvisoryLock,
  WritePurposes,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type Registry,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  append,
  loadAggregate,
  type StoredEvent,
  VersionConflictError,
} from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { runProjectionsForEvent } from "@cosmicdrift/kumiko-framework/pipeline";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { tenantHasBlockDeleteRows } from "../data-retention/index.ts";
import type { TenantDestructionHoldProvider } from "../shared/index.ts";
import { type TenantLifecycleStatus, tenantEntity, tenantTable } from "../tenant/index.ts";
import {
  DESTRUCTION_STAGE_MAX_PENDING_MS,
  DESTRUCTION_STAGE_MAX_PENDING_TICK_GAP_MS,
  DESTRUCTION_STAGE_MIN_SLICE_MS,
  DESTRUCTION_STAGE_TICK_BUDGET_MS,
  TENANT_AGGREGATE_TYPE,
  TENANT_DESTRUCTION_COMPLETED_EVENT_QN,
  TENANT_DESTRUCTION_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT,
  TENANT_DESTRUCTION_STARTED_EVENT_SHORT,
} from "./constants.ts";
import { invalidateTenantLifecycleGate, TEARDOWN_GATE_SETTLE_MS } from "./lifecycle-gate.ts";
import {
  type DestructionStage,
  type DestructionStageCtx,
  isDestructionPipelineComplete,
  pickNextStage,
} from "./stages.ts";

const tenantCrud = createEventStoreExecutor(tenantTable, tenantEntity, { entityName: "tenant" });

const FEATURE_PREFIX = "tenant-lifecycle:event:";

const TENANT_DESTRUCTION_LOCK_NAMESPACE = 0x74_64_65_73; // 'tdes'
const FNV32_OFFSET = 0x81_1c_9d_c5;
const FNV32_PRIME = 0x01_00_01_93;

// Cron ticks of the destruction job overlap (concurrency:"skip" does not hold across ticks),
// and two sweeps on one tenant make the loser's version conflict count as a failed stage
// attempt. A hash collision between tenants only skips one tick for the other tenant.
function tenantDestructionLockKey(tenantId: TenantId): number {
  let hash = FNV32_OFFSET;
  for (let i = 0; i < tenantId.length; i++) {
    hash = Math.imul(hash ^ tenantId.charCodeAt(i), FNV32_PRIME);
  }
  return (hash ^ TENANT_DESTRUCTION_LOCK_NAMESPACE) | 0;
}

type StageEventName =
  | typeof TENANT_DESTRUCTION_STARTED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT;

function qualified(short: StageEventName): string {
  return `${FEATURE_PREFIX}${short}`;
}

// What it takes to append to one tenant's stream and to report about it.
type TenantStream = Pick<DestructionStageCtx, "db" | "registry" | "tenantId" | "log">;

type ReplayedEvent = { readonly type: string; readonly payload: Record<string, unknown> };

function isStageEvent(event: ReplayedEvent, short: StageEventName, stageName: string): boolean {
  return event.type === qualified(short) && event.payload["stage"] === stageName;
}

function replayStageState(events: ReadonlyArray<ReplayedEvent>): {
  completed: Set<string>;
  abandoned: Set<string>;
  attemptsByStage: Map<string, number>;
} {
  const completed = new Set<string>();
  const abandoned = new Set<string>();
  const attemptsByStage = new Map<string, number>();
  for (const event of events) {
    const payload = event.payload;
    const stage = String(payload["stage"] ?? "");
    if (event.type === qualified(TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT)) {
      completed.add(stage);
      continue;
    }
    if (event.type === qualified(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT)) {
      abandoned.add(stage);
      continue;
    }
    if (event.type === qualified(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT)) {
      const prev = attemptsByStage.get(stage) ?? 0;
      attemptsByStage.set(stage, Math.max(prev, Number(payload["attempts"] ?? prev + 1)));
    }
  }
  return { completed, abandoned, attemptsByStage };
}

// A progressed event as the stage's latest lifecycle event means the previous
// tick handed over mid-stage; its stage-started is still the open one.
function isStageContinuation(events: ReadonlyArray<ReplayedEvent>, stageName: string): boolean {
  const stageEventTypes = new Set([
    qualified(TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT),
    qualified(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT),
    qualified(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT),
  ]);
  const lastStageEvent = events.findLast(
    (event) => stageEventTypes.has(event.type) && event.payload["stage"] === stageName,
  );
  return lastStageEvent?.type === qualified(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT);
}

// Start of the current attempt, followed by every pending tick since then.
function pendingTickInstants(
  events: readonly StoredEvent[],
  stageName: string,
): Temporal.Instant[] {
  const startIndex = events.findLastIndex((event) =>
    isStageEvent(event, TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT, stageName),
  );
  const started = events[startIndex];
  if (!started) return [];
  // Stage-started events written before startedAt existed fall back to their append time.
  const startedAt = started.payload["startedAt"];
  const instants = [
    typeof startedAt === "string" ? getTemporal().Instant.from(startedAt) : started.createdAt,
  ];
  for (const event of events.slice(startIndex + 1)) {
    const tickAt = event.payload["tickAt"];
    const isPendingTick =
      isStageEvent(event, TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT, stageName) &&
      typeof tickAt === "string";
    if (isPendingTick) instants.push(getTemporal().Instant.from(tickAt));
  }
  return instants;
}

function isPendingWindowOpen(
  events: readonly StoredEvent[],
  stageName: string,
  now: Temporal.Instant,
): boolean {
  const instants = pendingTickInstants(events, stageName);
  if (instants.length === 0) return false;
  let tickingMs = 0;
  let previous = instants[0];
  for (const instant of [...instants.slice(1), now]) {
    if (previous !== undefined) {
      const gapMs = instant.epochMilliseconds - previous.epochMilliseconds;
      tickingMs += Math.min(gapMs, DESTRUCTION_STAGE_MAX_PENDING_TICK_GAP_MS);
    }
    previous = instant;
  }
  return tickingMs <= DESTRUCTION_STAGE_MAX_PENDING_MS;
}

function lastEventVersion(events: ReadonlyArray<{ version: number }>): number {
  const last = events.at(-1);
  return last?.version ?? 0;
}

function loadTenantStream(db: DbRunner, tenantId: TenantId): Promise<readonly StoredEvent[]> {
  return loadAggregate(db, tenantId, SYSTEM_TENANT_ID);
}

function isStageSucceeded(events: ReadonlyArray<ReplayedEvent>, stageName: string): boolean {
  return events.some((event) =>
    isStageEvent(event, TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT, stageName),
  );
}

// The tenant row version follows its stream; a bare append() would leave it behind, so a
// SystemAdmin update gets version_conflict and a rebuild yields a different row than live.
async function appendTenantStageEvent(
  { db, registry, tenantId }: TenantStream,
  type: string,
  payload: Record<string, unknown>,
  expectedVersion: number,
): Promise<number> {
  const stored = await append(db, {
    aggregateId: tenantId,
    aggregateType: TENANT_AGGREGATE_TYPE,
    tenantId: SYSTEM_TENANT_ID,
    expectedVersion,
    type,
    payload,
    metadata: {
      userId: "system",
      requestId: `tenant-lifecycle:${type}`,
    },
  });
  await runProjectionsForEvent(stored, registry, db);
  return stored.version;
}

// No-op when `knownEvents` or a concurrent writer already recorded the stage as succeeded.
async function appendStageEventUnlessSucceeded(
  tenant: TenantStream,
  type: string,
  payload: Record<string, unknown> & { readonly stage: string },
  knownEvents: readonly StoredEvent[],
): Promise<number> {
  const expectedVersion = lastEventVersion(knownEvents);
  if (isStageSucceeded(knownEvents, payload.stage)) return expectedVersion;
  try {
    return await appendTenantStageEvent(tenant, type, payload, expectedVersion);
  } catch (err) {
    if (!(err instanceof VersionConflictError)) throw err;
    const events = await loadTenantStream(tenant.db, tenant.tenantId);
    if (isStageSucceeded(events, payload.stage)) {
      // skip: idempotent retry — stage already recorded before version conflict
      return lastEventVersion(events);
    }
    throw err;
  }
}

function updateTenantRow(
  db: DbRunner,
  tenantId: TenantId,
  update: Parameters<typeof tenantCrud.update>[0],
  options: { readonly skipOptimisticLock?: boolean } = {},
) {
  const scopedDb = createTenantDb({
    db,
    tenantId,
    mode: "system",
    reason: "tenant destruction updates the tenant being destroyed, outside its request scope",
  });
  return tenantCrud.update(update, createSystemUser(tenantId), scopedDb, {
    ...options,
    writePurpose: WritePurposes.erasure,
  });
}

async function setTenantLifecycleStatus(
  db: DbRunner,
  tenantId: TenantId,
  status: TenantLifecycleStatus,
): Promise<void> {
  await updateTenantRow(
    db,
    tenantId,
    { id: tenantId, changes: { status } },
    { skipOptimisticLock: true },
  );
  invalidateTenantLifecycleGate(tenantId);
}

// True while the tenant still owns rows whose blockDelete retention has not run out.
async function tenantOwnsRetentionHeldRows(args: {
  readonly db: DbRunner;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly now: Temporal.Instant;
}): Promise<boolean> {
  if (!args.registry.features.has("data-retention")) return false;
  return await tenantHasBlockDeleteRows(args);
}

async function haltPipelineOnAbandon(
  tenant: TenantStream,
  failure: { readonly stage: string; readonly attempts: number; readonly error: string },
): Promise<void> {
  const { stage, attempts, error } = failure;
  tenant.log?.(
    `[tenant-lifecycle] destruction halted: tenant ${tenant.tenantId} stage "${stage}" abandoned after ${attempts} attempt(s): ${error}`,
  );
  // Reload fresh instead of trusting a caller-supplied version: the failed
  // stage's own run() may have appended to this same aggregate (e.g.
  // tombstoneTenantRow's tenantCrud.update) before throwing, so any version
  // captured earlier in the pipeline is stale and would VersionConflict here.
  const eventsBeforeAbandon = await loadTenantStream(tenant.db, tenant.tenantId);
  const versionAfterAbandon = await appendTenantStageEvent(
    tenant,
    qualified(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT),
    { stage, attempts, error },
    lastEventVersion(eventsBeforeAbandon),
  );
  await recordDestructionFailed(tenant, { stage, error }, versionAfterAbandon);
}

async function recordDestructionFailed(
  tenant: TenantStream,
  failure: { readonly stage: string; readonly error: string },
  version: number,
): Promise<void> {
  await appendTenantStageEvent(
    tenant,
    TENANT_DESTRUCTION_FAILED_EVENT_QN,
    { ...failure, failedAt: getTemporal().Now.instant().toString() },
    version,
  );
  await setTenantLifecycleStatus(tenant.db, tenant.tenantId, "destroyFailed");
}

// The run that gave up may have died before it recorded the failure or changed the status.
async function finishAbandonedDestruction(
  tenant: TenantStream,
  events: readonly StoredEvent[],
): Promise<void> {
  if (events.some((event) => event.type === TENANT_DESTRUCTION_FAILED_EVENT_QN)) {
    await setTenantLifecycleStatus(tenant.db, tenant.tenantId, "destroyFailed");
    return;
  }
  const abandoned = events.findLast(
    (event) => event.type === qualified(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT),
  );
  await recordDestructionFailed(
    tenant,
    {
      stage: String(abandoned?.payload["stage"] ?? ""),
      error: String(abandoned?.payload["error"] ?? ""),
    },
    lastEventVersion(events),
  );
}

async function maybeAppendDestructionCompleted(
  tenant: TenantStream,
  completed: ReadonlySet<string>,
): Promise<void> {
  if (!isDestructionPipelineComplete(completed)) {
    // skip: pipeline still has pending stages
    return;
  }
  const events = await loadTenantStream(tenant.db, tenant.tenantId);
  if (events.some((event) => event.type === TENANT_DESTRUCTION_COMPLETED_EVENT_QN)) {
    // skip: idempotent — completion event already recorded
    return;
  }
  await appendTenantStageEvent(
    tenant,
    TENANT_DESTRUCTION_COMPLETED_EVENT_QN,
    { destroyedAt: getTemporal().Now.instant().toString() },
    lastEventVersion(events),
  );
}

type StageTickResult = {
  readonly done: boolean;
  readonly error?: string;
  readonly halted?: boolean;
  readonly progressed?: boolean;
  readonly pending?: boolean;
  readonly held?: boolean;
};

// `version` differs per caller: the catch path appends against the pre-run
// version, the no-progress path against the version reloaded after run().
async function recordFailedStageAttempt(
  tenant: TenantStream,
  failed: {
    readonly stage: DestructionStage;
    readonly attempt: number;
    readonly error: string;
    readonly version: number;
  },
): Promise<StageTickResult> {
  const { stage, attempt, error } = failed;
  tenant.log?.(
    `[tenant-lifecycle] stage attempt failed: tenant ${tenant.tenantId} stage "${stage.name}" attempt ${attempt}/${stage.maxAttempts}: ${error}`,
  );
  if (attempt >= stage.maxAttempts) {
    await haltPipelineOnAbandon(tenant, { stage: stage.name, attempts: attempt, error });
    return { done: false, error, halted: true };
  }
  await appendTenantStageEvent(
    tenant,
    qualified(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT),
    { stage: stage.name, attempts: attempt, error },
    failed.version,
  );
  return { done: false, error };
}

// A tick that neither finishes nor processes anything would otherwise loop forever,
// because progressed events do not count as attempts. A pending tick still appends a
// progressed event: without it the next tick would open a new stage-started and the
// pending window would never close.
async function recordIdleStageTick(
  tenant: TenantStream,
  tick: {
    readonly stage: DestructionStage;
    readonly attempt: number;
    readonly pending: boolean;
    readonly events: readonly StoredEvent[];
    readonly now: Temporal.Instant;
  },
): Promise<StageTickResult> {
  const { stage, attempt, pending, events, now } = tick;
  const version = lastEventVersion(events);
  if (pending && isPendingWindowOpen(events, stage.name, now)) {
    await appendTenantStageEvent(
      tenant,
      qualified(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT),
      {
        stage: stage.name,
        attempts: attempt,
        processed: 0,
        pending: true,
        tickAt: now.toString(),
      },
      version,
    );
    return { done: false, pending: true };
  }
  const error = pending
    ? `stage "${stage.name}" still pending after ${DESTRUCTION_STAGE_MAX_PENDING_MS / 60_000} min`
    : `stage "${stage.name}" made no progress`;
  return await recordFailedStageAttempt(tenant, { stage, attempt, error, version });
}

export async function runNextDestructionStage(
  args: Omit<DestructionStageCtx, "deadlineAt" | "now"> & {
    readonly deadlineAt?: number;
    readonly now?: Temporal.Instant;
  },
): Promise<StageTickResult> {
  const now = args.now ?? getTemporal().Now.instant();
  const events = await loadTenantStream(args.db, args.tenantId);
  const { completed, abandoned, attemptsByStage } = replayStageState(events);

  if (abandoned.size > 0) {
    await finishAbandonedDestruction(args, events);
    return { done: false, error: "pipeline_abandoned", halted: true };
  }

  const next = pickNextStage(completed, abandoned);
  if (!next) {
    await maybeAppendDestructionCompleted(args, completed);
    return { done: isDestructionPipelineComplete(completed) };
  }

  // Parking is no stage attempt: no stage-started event, no attempt count, no failure.
  if (
    next.name === "tenant-row" &&
    (await tenantOwnsRetentionHeldRows({
      db: args.db,
      registry: args.registry,
      tenantId: args.tenantId,
      now,
    }))
  ) {
    await setTenantLifecycleStatus(args.db, args.tenantId, "destroyHeld");
    return { done: false, held: true };
  }

  const priorAttempts = attemptsByStage.get(next.name) ?? 0;
  const attempt = priorAttempts + 1;
  const ctx: DestructionStageCtx = {
    ...args,
    deadlineAt: args.deadlineAt ?? Date.now() + DESTRUCTION_STAGE_TICK_BUDGET_MS,
    now,
  };

  let version = lastEventVersion(events);
  if (!isStageContinuation(events, next.name)) {
    version = await appendStageEventUnlessSucceeded(
      args,
      qualified(TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT),
      { stage: next.name, attempts: attempt, startedAt: now.toString() },
      events,
    );
  }

  try {
    const outcome = await next.run(ctx);
    // next.run() may itself have appended events to this aggregate (e.g.
    // tombstoneTenantRow updates the tenant row on the same stream) — reload
    // the version fresh instead of trusting the pre-run `version`, or this
    // append throws VersionConflictError on every stage whose run() writes.
    const eventsAfterRun = await loadTenantStream(args.db, args.tenantId);
    if (!outcome.done && outcome.processed === 0) {
      return await recordIdleStageTick(args, {
        stage: next,
        attempt,
        pending: outcome.pending === true,
        events: eventsAfterRun,
        now,
      });
    }
    if (!outcome.done) {
      await appendTenantStageEvent(
        args,
        qualified(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT),
        { stage: next.name, attempts: attempt, processed: outcome.processed },
        lastEventVersion(eventsAfterRun),
      );
      return { done: false, progressed: true };
    }
    version = await appendStageEventUnlessSucceeded(
      args,
      qualified(TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT),
      { stage: next.name, attempts: attempt },
      eventsAfterRun,
    );

    const completedAfter = new Set([...completed, next.name]);
    await maybeAppendDestructionCompleted(args, completedAfter);
    return { done: isDestructionPipelineComplete(completedAfter) };
  } catch (err) {
    return await recordFailedStageAttempt(args, {
      stage: next,
      attempt,
      error: err instanceof Error ? err.message : String(err),
      version,
    });
  }
}

function destroyRequestedDueWhere(now: Temporal.Instant): WhereObject {
  return {
    status: "destroyRequested",
    gracePeriodEnd: { lte: now.subtract({ milliseconds: TEARDOWN_GATE_SETTLE_MS }) },
  };
}

const destroyingWhere: WhereObject = { status: "destroying" };

export async function hasTenantDestructionWork(
  reads: Pick<TenantDb, "count">,
  now: Temporal.Instant,
): Promise<boolean> {
  const [due, destroying] = await Promise.all([
    reads.count(tenantTable, destroyRequestedDueWhere(now)),
    reads.count(tenantTable, destroyingWhere),
  ]);
  return due > 0 || destroying > 0;
}

// A destroyHeld tenant is not sweep work: the daily retention run releases it once its last held row
// is gone, and the sweep then runs tenant-row as a fresh first attempt.
export const tenantDestructionHoldProvider: TenantDestructionHoldProvider = {
  async isParked({ db, tenantId }) {
    return (await tenantStatusOf(db, tenantId)) === "destroyHeld";
  },
  async releaseIfFree({ db, registry, tenantId, now }) {
    if ((await tenantStatusOf(db, tenantId)) !== "destroyHeld") return false;
    if (await tenantOwnsRetentionHeldRows({ db, registry, tenantId, now })) return false;
    await setTenantLifecycleStatus(db, tenantId, "destroying");
    return true;
  },
};

async function tenantStatusOf(db: DbRunner, tenantId: TenantId): Promise<string | undefined> {
  const row = await fetchOne<{ status: string }>(db, tenantTable, { id: tenantId });
  return row?.status;
}

/** Cron entry: start destruction for tenants past grace, then advance stages. */
export async function runTenantDestructionSweep(
  args: Omit<DestructionStageCtx, "tenantId" | "deadlineAt" | "now"> & {
    readonly now?: Temporal.Instant;
  },
): Promise<{ readonly triggered: number; readonly advanced: number }> {
  const now = args.now ?? getTemporal().Now.instant();
  const due = await selectMany<{ id: string }>(args.db, tenantTable, destroyRequestedDueWhere(now));

  let triggered = 0;
  for (const row of due) {
    const tenantId = row.id;
    const locked = await tryWithSessionAdvisoryLock(
      args.db,
      tenantDestructionLockKey(tenantId),
      async () => {
        // A peer sweep may have started this tenant after our `due` select.
        if ((await tenantStatusOf(args.db, tenantId)) !== "destroyRequested") return false;
        const version = lastEventVersion(await loadTenantStream(args.db, tenantId));
        // Version-guarded (no skipOptimisticLock): a concurrent cancel-destruction
        // between the `due` select above and this write also appends to the same
        // tenant stream, so an unguarded overwrite here would silently revert the
        // cancellation. A version conflict means we lost that race — skip, the
        // tenant is no longer due and the next tick re-evaluates it.
        const result = await updateTenantRow(args.db, tenantId, {
          id: tenantId,
          version,
          changes: { status: "destroying", destroyStartedAt: now },
        });
        if (!result.isSuccess) return false;
        invalidateTenantLifecycleGate(tenantId);
        await appendTenantStageEvent(
          { ...args, tenantId },
          qualified(TENANT_DESTRUCTION_STARTED_EVENT_SHORT),
          { startedAt: now.toString() },
          version + 1,
        );
        return true;
      },
    );
    if (locked.acquired && locked.value) triggered++;
  }

  let advanced = 0;
  const destroying = await selectMany<{ id: string }>(args.db, tenantTable, destroyingWhere);
  // One budget per sweep tick, split evenly so a large tenant cannot eat the
  // window and starve the ones behind it. Each slice starts when its tenant
  // starts: anchoring to a shared tick deadline would hand tenants after an
  // overrun a zero slice, and a no-progress stage counts as a failed attempt.
  const sliceMs = Math.max(
    DESTRUCTION_STAGE_MIN_SLICE_MS,
    DESTRUCTION_STAGE_TICK_BUDGET_MS / Math.max(1, destroying.length),
  );
  for (const row of destroying) {
    const tenantDeadlineAt = Date.now() + sliceMs;
    try {
      const locked = await tryWithSessionAdvisoryLock(
        args.db,
        tenantDestructionLockKey(row.id),
        async () => {
          // A peer sweep may have finished or halted this tenant after our `destroying` select.
          if ((await tenantStatusOf(args.db, row.id)) !== "destroying") return undefined;
          return await runNextDestructionStage({
            ...args,
            now,
            tenantId: row.id,
            deadlineAt: tenantDeadlineAt,
          });
        },
      );
      const result = locked.acquired ? locked.value : undefined;
      if (result && !result.error && !result.halted && !result.held) advanced++;
    } catch (err) {
      // Isolate the failure to this tenant — an uncaught throw here must not
      // abort the whole sweep tick and starve every other "destroying" tenant
      // of progress. The tenant stays "destroying" and the next tick retries.
      args.log?.(
        `[tenant-lifecycle] sweep: unexpected error advancing tenant ${row.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return { triggered, advanced };
}

export { invalidateTenantLifecycleGate, resolveTenantLifecycleGate } from "./lifecycle-gate.ts";
