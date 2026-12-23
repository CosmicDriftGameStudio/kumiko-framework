/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DbRunner, TenantDb, WhereObject } from "@cosmicdrift/kumiko-framework/db";
import { fetchOne, selectMany, tryWithSessionAdvisoryLock } from "@cosmicdrift/kumiko-framework/db";
import type { Registry, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { StoredEvent } from "@cosmicdrift/kumiko-framework/event-store";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { tenantHasBlockDeleteRows } from "../data-retention/index.ts";
import { runInSubTransaction, type TenantDestructionHoldProvider } from "../shared/index.ts";
import { tenantTable } from "../tenant/index.ts";
import {
  DESTRUCTION_STAGE_MAX_PENDING_MS,
  DESTRUCTION_STAGE_MIN_SLICE_MS,
  DESTRUCTION_STAGE_TICK_BUDGET_MS,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT,
  TENANT_DESTRUCTION_STARTED_EVENT_SHORT,
} from "./constants.ts";
import {
  appendStageEventUnlessSucceeded,
  appendTenantStageEvent,
  finishAbandonedDestruction,
  haltPipelineOnAbandon,
  isPendingWindowOpen,
  isStageContinuation,
  lastEventVersion,
  loadTenantStream,
  maybeAppendDestructionCompleted,
  qualified,
  replayStageState,
  setTenantLifecycleStatus,
  type TenantStream,
  updateTenantRow,
} from "./destruction-stream.ts";
import { invalidateTenantLifecycleGate, TEARDOWN_GATE_SETTLE_MS } from "./lifecycle-gate.ts";
import {
  type DestructionStage,
  type DestructionStageCtx,
  isDestructionPipelineComplete,
  pickNextStage,
} from "./stages.ts";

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

// A tick that continues a handed-over stage keeps its open stage-started event.
async function openStageAttempt(
  tenant: TenantStream,
  events: readonly StoredEvent[],
  opening: { readonly stage: string; readonly attempt: number; readonly now: Temporal.Instant },
): Promise<number> {
  const { stage, attempt, now } = opening;
  if (isStageContinuation(events, stage)) return lastEventVersion(events);
  return await appendStageEventUnlessSucceeded(
    tenant,
    qualified(TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT),
    { stage, attempts: attempt, startedAt: now.toString() },
    events,
  );
}

async function recordUnfinishedStageTick(
  tenant: TenantStream,
  outcome: { readonly processed: number; readonly pending?: boolean },
  tick: {
    readonly stage: DestructionStage;
    readonly attempt: number;
    readonly events: readonly StoredEvent[];
    readonly now: Temporal.Instant;
  },
): Promise<StageTickResult> {
  if (outcome.processed === 0) {
    return await recordIdleStageTick(tenant, { ...tick, pending: outcome.pending === true });
  }
  await appendTenantStageEvent(
    tenant,
    qualified(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT),
    { stage: tick.stage.name, attempts: tick.attempt, processed: outcome.processed },
    lastEventVersion(tick.events),
  );
  return { done: false, progressed: true };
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

  let version = await openStageAttempt(args, events, { stage: next.name, attempt, now });

  try {
    const outcome = await next.run(ctx);
    // next.run() may itself have appended events to this aggregate (e.g.
    // tombstoneTenantRow updates the tenant row on the same stream) — reload
    // the version fresh instead of trusting the pre-run `version`, or this
    // append throws VersionConflictError on every stage whose run() writes.
    const eventsAfterRun = await loadTenantStream(args.db, args.tenantId);
    if (!outcome.done) {
      return await recordUnfinishedStageTick(args, outcome, {
        stage: next,
        attempt,
        events: eventsAfterRun,
        now,
      });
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
      error: errorMessageOf(err),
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
    try {
      const locked = await tryWithSessionAdvisoryLock(
        args.db,
        tenantDestructionLockKey(row.id),
        () => startDueDestruction(args, row.id, now),
      );
      if (locked.acquired && locked.value) triggered++;
    } catch (err) {
      args.log?.(
        `[tenant-lifecycle] sweep: unexpected error starting tenant ${row.id}: ${errorMessageOf(err)}`,
      );
    }
  }

  const advanced = await advanceDestroyingTenants({ ...args, now });
  return { triggered, advanced };
}

// Runs under the tenant's destruction lock; false when the tenant is no longer due.
async function startDueDestruction(
  args: Omit<TenantStream, "tenantId">,
  tenantId: TenantId,
  now: Temporal.Instant,
): Promise<boolean> {
  // A peer sweep may have started this tenant after our `due` select.
  if ((await tenantStatusOf(args.db, tenantId)) !== "destroyRequested") return false;
  const version = lastEventVersion(await loadTenantStream(args.db, tenantId));
  // Version-guarded (no skipOptimisticLock): a concurrent cancel-destruction
  // between the `due` select and this write also appends to the same
  // tenant stream, so an unguarded overwrite here would silently revert the
  // cancellation. A version conflict means we lost that race — skip, the
  // tenant is no longer due and the next tick re-evaluates it.
  const started = await runInSubTransaction(args.db, async (tx) => {
    const result = await updateTenantRow(tx, tenantId, {
      id: tenantId,
      version,
      changes: { status: "destroying", destroyStartedAt: now },
    });
    if (!result.isSuccess) return false;
    await appendTenantStageEvent(
      { ...args, db: tx, tenantId },
      qualified(TENANT_DESTRUCTION_STARTED_EVENT_SHORT),
      { startedAt: now.toString() },
      version + 1,
    );
    return true;
  });
  if (started) invalidateTenantLifecycleGate(tenantId);
  return started;
}

async function advanceDestroyingTenants(
  args: Omit<DestructionStageCtx, "tenantId" | "deadlineAt">,
): Promise<number> {
  const destroying = await selectMany<{ id: string }>(args.db, tenantTable, destroyingWhere);
  // One budget per sweep tick, split evenly so a large tenant cannot eat the
  // window and starve the ones behind it. Each slice starts when its tenant
  // starts: anchoring to a shared tick deadline would hand tenants after an
  // overrun a zero slice, and a no-progress stage counts as a failed attempt.
  const sliceMs = Math.max(
    DESTRUCTION_STAGE_MIN_SLICE_MS,
    DESTRUCTION_STAGE_TICK_BUDGET_MS / Math.max(1, destroying.length),
  );
  let advanced = 0;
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
        `[tenant-lifecycle] sweep: unexpected error advancing tenant ${row.id}: ${errorMessageOf(err)}`,
      );
    }
  }
  return advanced;
}

export { invalidateTenantLifecycleGate, resolveTenantLifecycleGate } from "./lifecycle-gate.ts";
