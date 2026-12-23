/// <reference types="temporal-polyfill/global" preserve="true" />
import type { DbRunner } from "../db/connection.ts";
import {
  advanceConsumerPastEventReturning,
  removePendingGapReturning,
  selectConsumerForUpdate,
  selectSnapshotXmax,
  updateConsumerStatusReturning,
} from "../db/queries/event-consumer.ts";
import {
  selectNextEventIdAfter,
  selectSmallestVisibleIdInRanges,
} from "../db/queries/event-store.ts";
import {
  coerceRow,
  runInNewTransaction,
  runInSavepointIfSupported,
  runnerCanBeginTransaction,
  selectMany,
} from "../db/query.ts";
import { extractTableInfo } from "../db/table-info.ts";
import { getEventsHighWaterMark } from "../event-store/index.ts";
import {
  eventConsumerStateTable,
  type PendingGapEntry,
  SHARED_INSTANCE_SENTINEL,
} from "./event-consumer-state.ts";
import type { ConsumerStateRow, ConsumerStateRowShape } from "./event-dispatcher-delivery.ts";
import {
  mergeContiguousGapRanges,
  rangeContainsId,
  splitRangeExcludingIds,
  toIdRanges,
} from "./pending-gap-ranges.ts";

// --- Ops recovery surface ---
//
// These are intentionally verb-distinct; each maps to a CLI sub-command.
// They all target a single consumer row by name. Every call returns the
// state after the write so the CLI can echo what actually changed.
//
// Semantics:
//   restartConsumer   status="dead" → "idle", attempts=0, lastError=null.
//                     Cursor unchanged → next pass retries the SAME event
//                     that poisoned the consumer. For transient failures.
//   disableConsumer   status=* → "disabled". Dispatcher skips this consumer
//                     until enableConsumer() flips it back.
//   enableConsumer    status="disabled" → "idle". No-op on any other state.
//   skipPoisonEvent   cursor advances past the first event after the
//                     current cursor (the one that's failing). attempts=0,
//                     lastError=null, status="idle". For events that will
//                     never succeed (broken payload, removed feature code).

function normalizeConsumerState(row: ConsumerStateRowShape): ConsumerRecoveryState {
  return {
    name: row.name,
    instanceId: row.instanceId,
    status: row.status,
    lastProcessedEventId: row.lastProcessedEventId,
    attempts: row.attempts,
    rearmCount: row.rearmCount,
    lastError: row.lastError,
    updatedAt: row.updatedAt,
  };
}

// Distinguishes operator-correctable rejections from unexpected failures so callers can show a fixed message.
export type ConsumerTransitionRejection = "unknown-consumer" | "wrong-status";

export class ConsumerTransitionError extends Error {
  constructor(
    readonly rejection: ConsumerTransitionRejection,
    message: string,
  ) {
    super(message);
    this.name = "ConsumerTransitionError";
  }
}

export type ConsumerRecoveryState = {
  readonly name: string;
  readonly instanceId: string;
  readonly status: string;
  readonly lastProcessedEventId: bigint;
  readonly attempts: number;
  readonly rearmCount: number;
  readonly lastError: string | null;
  readonly updatedAt: Temporal.Instant;
};

function unknownConsumer(name: string, instanceId: string): ConsumerTransitionError {
  return new ConsumerTransitionError(
    "unknown-consumer",
    `Consumer "${name}" (instance_id="${instanceId}") has no state row — it hasn't run yet, the name is misspelled, or the instance is misspelled. ` +
      `For per-instance consumers pass the instance_id explicitly; shared consumers use the default.`,
  );
}

// Ops calls default to the SHARED_INSTANCE_SENTINEL row — that's the only
// row shared-delivery consumers have, so legacy CLI invocations without
// --instance-id keep working. Per-instance consumers require an explicit
// instanceId: picking one of N shards arbitrarily ("first row wins") or
// mutating all shards simultaneously ("bounce every instance") are both
// worse than a loud missing-arg error on the CLI.
async function requireConsumerRow(
  db: DbRunner,
  name: string,
  instanceId: string,
): Promise<ConsumerStateRowShape> {
  const [row] = await selectMany<ConsumerStateRow>(db, eventConsumerStateTable, {
    name,
    instanceId,
  });
  if (!row) throw unknownConsumer(name, instanceId);
  return row;
}

function coerceConsumerRow(raw: Record<string, unknown>): ConsumerStateRow {
  return coerceRow<ConsumerStateRow>(raw, extractTableInfo(eventConsumerStateTable));
}

function stateAfterWrite(
  raw: Record<string, unknown> | undefined,
  name: string,
  instanceId: string,
  vanished: string,
): ConsumerRecoveryState {
  if (!raw) {
    throw new Error(`Consumer "${name}" (instance_id="${instanceId}") ${vanished} — retry.`);
  }
  return normalizeConsumerState(coerceConsumerRow(raw));
}

async function applyConsumerStatusTransition(
  db: DbRunner,
  name: string,
  instanceId: string,
  targetStatus: "idle" | "disabled",
): Promise<ConsumerRecoveryState> {
  const raw = await updateConsumerStatusReturning(db, name, instanceId, targetStatus);
  return stateAfterWrite(raw, name, instanceId, "vanished between read and write");
}

async function returnConsumerToIdleFrom(
  db: DbRunner,
  name: string,
  instanceId: string,
  requiredStatus: "dead" | "disabled",
  wrongStatusHint: string,
): Promise<ConsumerRecoveryState> {
  const before = await requireConsumerRow(db, name, instanceId);
  if (before.status !== requiredStatus) {
    throw new ConsumerTransitionError(
      "wrong-status",
      `Consumer "${name}" (instance_id="${instanceId}") is not ${requiredStatus} (status="${before.status}"). ${wrongStatusHint}`,
    );
  }
  return applyConsumerStatusTransition(db, name, instanceId, "idle");
}

export async function restartConsumer(
  db: DbRunner,
  name: string,
  instanceId: string = SHARED_INSTANCE_SENTINEL,
): Promise<ConsumerRecoveryState> {
  return returnConsumerToIdleFrom(
    db,
    name,
    instanceId,
    "dead",
    'Restart only applies to dead consumers; use "enable" for a disabled one.',
  );
}

export async function disableConsumer(
  db: DbRunner,
  name: string,
  instanceId: string = SHARED_INSTANCE_SENTINEL,
): Promise<ConsumerRecoveryState> {
  await requireConsumerRow(db, name, instanceId);
  return applyConsumerStatusTransition(db, name, instanceId, "disabled");
}

export async function enableConsumer(
  db: DbRunner,
  name: string,
  instanceId: string = SHARED_INSTANCE_SENTINEL,
): Promise<ConsumerRecoveryState> {
  return returnConsumerToIdleFrom(
    db,
    name,
    instanceId,
    "disabled",
    'Enable only flips disabled → idle; use "restart" for a dead consumer.',
  );
}

// A pool connection opens its own transaction; inside a handler transaction the
// locked read and writes join it, confined to a savepoint.
function runInOwnTransactionOrSavepoint<T>(
  db: DbRunner,
  fn: (tx: DbRunner) => Promise<T>,
): Promise<T> {
  return runnerCanBeginTransaction(db)
    ? runInNewTransaction(db, fn)
    : runInSavepointIfSupported(db, fn);
}

// Delivery stops at the poison event, so ids between the cursor and it were
// invisible during that pass (in-flight commits); keeping them as a pending gap
// avoids losing them when the cursor jumps over.
async function invisibleWindowGap(
  tx: DbRunner,
  cursor: bigint,
  poisonId: bigint,
): Promise<PendingGapEntry | null> {
  const windowStart = cursor + 1n;
  if (poisonId <= windowStart) return null;
  return {
    from: windowStart.toString(),
    to: (poisonId - 1n).toString(),
    xmax: await selectSnapshotXmax(tx),
  };
}

// skipPoisonEvent skips the event whose handler failed last
// (last_failed_event_id, set by the delivery's halt-on-poison branch): inside
// pending_gaps it is split out of its range, otherwise the cursor moves onto
// it. Without a recorded id (consumer parked before that column existed) it
// falls back to a guess: the smallest visible pending-gap id, else the next
// event after the cursor. Single TX so concurrent dispatcher passes can't
// double-advance. Nothing to skip → idempotent no-op.
export async function skipPoisonEvent(
  db: DbRunner,
  name: string,
  instanceId: string = SHARED_INSTANCE_SENTINEL,
  options: { readonly requireStatus?: string } = {},
): Promise<ConsumerRecoveryState & { readonly skippedEventId: bigint | null }> {
  return runInOwnTransactionOrSavepoint(db, async (tx) => {
    // Locked read: a dispatcher turn committing new gaps between an unlocked
    // read and the pending_gaps overwrite below would have them dropped.
    const locked = await selectConsumerForUpdate(tx, name, instanceId);
    if (!locked) throw unknownConsumer(name, instanceId);
    const before = coerceConsumerRow(locked);
    const { requireStatus } = options;
    if (requireStatus !== undefined && before.status !== requireStatus) {
      throw new ConsumerTransitionError(
        "wrong-status",
        `Consumer "${name}" (instance_id="${instanceId}") is "${before.status}", not "${requireStatus}"; nothing skipped.`,
      );
    }
    const pendingGaps = before.pendingGaps;
    const failedEventId = before.lastFailedEventId;
    const failedIsPending =
      failedEventId !== null && pendingGaps.some((gap) => rangeContainsId(gap, failedEventId));
    const failedIsAboveCursor =
      failedEventId !== null && failedEventId > before.lastProcessedEventId;

    const pendingPoisonId = failedIsPending
      ? failedEventId
      : failedIsAboveCursor
        ? null
        : await selectSmallestVisibleIdInRanges(tx, toIdRanges(pendingGaps));

    if (pendingPoisonId !== null) {
      const newPendingGaps = pendingGaps.flatMap((gap) =>
        rangeContainsId(gap, pendingPoisonId)
          ? splitRangeExcludingIds(gap, [pendingPoisonId])
          : [gap],
      );
      const raw = await removePendingGapReturning(
        tx,
        name,
        instanceId,
        mergeContiguousGapRanges(newPendingGaps),
      );
      return {
        ...stateAfterWrite(raw, name, instanceId, "vanished mid-skip"),
        skippedEventId: pendingPoisonId,
      };
    }

    const poisonId = failedIsAboveCursor
      ? failedEventId
      : await selectNextEventIdAfter(tx, before.lastProcessedEventId);
    if (poisonId === null) {
      const [unchanged] = await selectMany<ConsumerStateRow>(tx, eventConsumerStateTable, {
        name,
        instanceId,
      });
      if (!unchanged)
        throw new Error(`Consumer "${name}" (instance_id="${instanceId}") vanished — retry.`);
      return { ...normalizeConsumerState(unchanged), skippedEventId: null };
    }
    const gapToAdd = await invisibleWindowGap(tx, before.lastProcessedEventId, poisonId);
    const raw = await advanceConsumerPastEventReturning(
      tx,
      name,
      instanceId,
      poisonId,
      mergeContiguousGapRanges(gapToAdd ? [...pendingGaps, gapToAdd] : pendingGaps),
    );
    return {
      ...stateAfterWrite(raw, name, instanceId, "vanished mid-skip"),
      skippedEventId: poisonId,
    };
  });
}

// Read-only status for one consumer shard — CLI surface.
export async function getConsumerState(
  db: DbRunner,
  name: string,
  instanceId: string = SHARED_INSTANCE_SENTINEL,
): Promise<ConsumerRecoveryState | null> {
  const [row] = await selectMany<ConsumerStateRow>(db, eventConsumerStateTable, {
    name,
    instanceId,
  });
  return row ? normalizeConsumerState(row) : null;
}

// Shared shards only; names without a state row are absent from the result.
export async function getSharedConsumerStates(
  db: DbRunner,
  names: readonly string[],
): Promise<ReadonlyMap<string, ConsumerRecoveryState>> {
  const rows = await selectMany<ConsumerStateRow>(db, eventConsumerStateTable, {
    name: names,
    instanceId: SHARED_INSTANCE_SENTINEL,
  });
  return new Map(rows.map((row) => [row.name, normalizeConsumerState(row)]));
}

type ConsumerShard = Pick<
  ConsumerRecoveryState,
  "name" | "instanceId" | "status" | "lastProcessedEventId" | "attempts" | "lastError"
>;

// List every consumer the registry knows about, joined with all shard rows
// from the state table. One entry per (name, instance_id) shard. Consumers
// that have never run appear with status="never-run" and instance_id =
// SHARED_INSTANCE_SENTINEL — a placeholder, because without a running
// dispatcher we can't know the instance-ids of per-instance consumers yet.
// Mirrors listProjectionsWithState — the registry (not the DB) is the
// source-of-truth for which consumer-names exist; the DB is the source-
// of-truth for which instance-shards have been seen.
export async function listConsumersWithState(
  db: DbRunner,
  registeredNames: readonly string[],
): Promise<readonly ConsumerShard[]> {
  const stateRows = await selectMany<ConsumerStateRow>(db, eventConsumerStateTable);
  const registered = new Set(registeredNames);

  // Rows of unregistered names are stale leftovers of an older deploy.
  const shards = stateRows
    .filter((r) => registered.has(r.name))
    .map((r) => ({
      name: r.name,
      instanceId: r.instanceId,
      status: r.status,
      lastProcessedEventId: r.lastProcessedEventId,
      attempts: r.attempts,
      lastError: r.lastError,
    }));
  const seenNames = new Set(shards.map((shard) => shard.name));
  const neverRun = registeredNames
    .filter((name) => !seenNames.has(name))
    .map((name) => ({
      name,
      instanceId: SHARED_INSTANCE_SENTINEL,
      status: "never-run",
      lastProcessedEventId: 0n,
      attempts: 0,
      lastError: null,
    }));
  return [...shards, ...neverRun];
}

export type ConsumerProgress = ConsumerShard & {
  // Global MAX(events.id) at query time.
  readonly highWaterMark: bigint;
  // HWM - cursor. 0n when caught-up. Disabled consumers often show high
  // lag intentionally (ops parks them before pruning).
  readonly lag: bigint;
};

// Like listConsumersWithState, but also returns HWM + lag per consumer.
// Async consumers (MSPs) lag behind inline projections because they run
// post-commit — lag is the primary signal for backpressure, dead consumers,
// or dispatcher stalls. Programmatic callers can map the result to a
// `kumiko_consumer_lag{name}` Prometheus gauge.
// guard:dup-ok — intentionale Parallele zu getAllProjectionProgress; Consumer ≠ Projection (verschiedene Subsysteme)
export async function getAllConsumerProgress(
  db: DbRunner,
  registeredNames: readonly string[],
): Promise<readonly ConsumerProgress[]> {
  const [consumers, highWaterMark] = await Promise.all([
    listConsumersWithState(db, registeredNames),
    getEventsHighWaterMark(db),
  ]);

  return consumers.map((c) => ({
    ...c,
    highWaterMark,
    lag: highWaterMark - c.lastProcessedEventId,
  }));
}
