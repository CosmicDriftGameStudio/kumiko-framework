/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DbRunner } from "@cosmicdrift/kumiko-framework/db";
import { createEventStoreExecutor, WritePurposes } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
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
import { type TenantLifecycleStatus, tenantEntity, tenantTable } from "../tenant/index.ts";
import {
  DESTRUCTION_STAGE_MAX_PENDING_MS,
  DESTRUCTION_STAGE_MAX_PENDING_TICK_GAP_MS,
  TENANT_AGGREGATE_TYPE,
  TENANT_DESTRUCTION_COMPLETED_EVENT_QN,
  TENANT_DESTRUCTION_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT,
  TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT,
  type TENANT_DESTRUCTION_STARTED_EVENT_SHORT,
} from "./constants.ts";
import { invalidateTenantLifecycleGate } from "./lifecycle-gate.ts";
import { type DestructionStageCtx, isDestructionPipelineComplete } from "./stages.ts";

const tenantCrud = createEventStoreExecutor(tenantTable, tenantEntity, { entityName: "tenant" });

const FEATURE_PREFIX = "tenant-lifecycle:event:";

type StageEventName =
  | typeof TENANT_DESTRUCTION_STARTED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_STARTED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_FAILED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_SHORT
  | typeof TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_SHORT;

export function qualified(short: StageEventName): string {
  return `${FEATURE_PREFIX}${short}`;
}

// What it takes to append to one tenant's stream and to report about it.
export type TenantStream = Pick<DestructionStageCtx, "db" | "registry" | "tenantId" | "log">;

type ReplayedEvent = { readonly type: string; readonly payload: Record<string, unknown> };

function isStageEvent(event: ReplayedEvent, short: StageEventName, stageName: string): boolean {
  return event.type === qualified(short) && event.payload["stage"] === stageName;
}

export function replayStageState(events: ReadonlyArray<ReplayedEvent>): {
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
export function isStageContinuation(
  events: ReadonlyArray<ReplayedEvent>,
  stageName: string,
): boolean {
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

export function isPendingWindowOpen(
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

export function lastEventVersion(events: ReadonlyArray<{ version: number }>): number {
  const last = events.at(-1);
  return last?.version ?? 0;
}

export function loadTenantStream(
  db: DbRunner,
  tenantId: TenantId,
): Promise<readonly StoredEvent[]> {
  return loadAggregate(db, tenantId, SYSTEM_TENANT_ID);
}

function isStageSucceeded(events: ReadonlyArray<ReplayedEvent>, stageName: string): boolean {
  return events.some((event) =>
    isStageEvent(event, TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_SHORT, stageName),
  );
}

// The tenant row version follows its stream; a bare append() would leave it behind, so a
// SystemAdmin update gets version_conflict and a rebuild yields a different row than live.
export async function appendTenantStageEvent(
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
export async function appendStageEventUnlessSucceeded(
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

export function updateTenantRow(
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

export async function setTenantLifecycleStatus(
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

export async function haltPipelineOnAbandon(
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
export async function finishAbandonedDestruction(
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

export async function maybeAppendDestructionCompleted(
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
