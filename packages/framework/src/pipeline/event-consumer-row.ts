/// <reference types="temporal-polyfill/global" preserve="true" />

import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { DbConnection, DbRunner, DbTx } from "../db/connection.ts";
import {
  insertConsumerIfAbsent,
  markConsumerProcessing,
  rearmDeadConsumer,
  selectConsumerForUpdate,
  selectConsumerForUpdateSkipLocked,
  selectProvablyIdleConsumerPairs,
  updateConsumerDeliveryOutcome,
} from "../db/queries/event-consumer.ts";
import { coerceRow } from "../db/query.ts";
import { extractTableInfo } from "../db/table-info.ts";
import {
  ConsumerStatuses,
  eventConsumerStateTable,
  type PendingGapEntry,
  SHARED_INSTANCE_SENTINEL,
} from "./event-consumer-state.ts";
import type { ConsumerStateRow, DeliveryOutcome } from "./event-dispatcher-delivery.ts";
import type { EventConsumer } from "./event-dispatcher-types.ts";

function toStateRow(rawState: Parameters<typeof coerceRow>[0]): ConsumerStateRow {
  return coerceRow<ConsumerStateRow>(rawState, extractTableInfo(eventConsumerStateTable));
}

export type AcquireOutcome =
  | { readonly state: ConsumerStateRow; readonly skip: null }
  | {
      readonly state: null;
      readonly skip: "locked_by_other_instance" | "disabled" | "not_registered";
    }
  | { readonly state: null; readonly skip: "dead"; readonly rearmExhausted: boolean };

// Lock the consumer's state row with SKIP LOCKED. No in-tx bootstrap: start() pre-registers
// every consumer so event retention sees its cursor as soon as the process is up. A lazily
// created cursor would be absent during a prune, and the consumer's events silently deleted.
// "not_registered" in production means start() was not called or the row was deleted externally.
export async function acquireConsumerState(
  tx: DbTx,
  name: string,
  instanceId: string,
  rearmCooldownMs: number,
  maxRearmCount: number,
): Promise<AcquireOutcome> {
  const rawState = await selectConsumerForUpdateSkipLocked(tx, name, instanceId);
  // No row, or SKIP LOCKED filtered it out because another instance holds the lock. One query
  // cannot tell them apart, so report a skip reason instead of losing deliveries silently.
  if (!rawState) return { state: null, skip: "not_registered" };

  const state = toStateRow(rawState);
  if (state.status === ConsumerStatuses.disabled) return { state: null, skip: "disabled" };
  if (state.status !== ConsumerStatuses.dead) return { state, skip: null };
  if (isRearmDue(state, rearmCooldownMs, maxRearmCount)) {
    const rearmed = await rearmDeadConsumer(tx, name, instanceId);
    if (rearmed) return { state: toStateRow(rearmed), skip: null };
  }
  // The consumer pass reports rearm exhaustion once per process, which needs state across passes
  // that this function does not have.
  return { state: null, skip: "dead", rearmExhausted: state.rearmCount >= maxRearmCount };
}

// A transient failure (e.g. a Meilisearch blip) should not need an operator to run
// restartConsumer(). The cooldown since the last write (the death or a prior re-arm) gates the
// retry; maxRearmCount stops a poison event from looping re-arm, fail, dead forever.
function isRearmDue(
  state: ConsumerStateRow,
  rearmCooldownMs: number,
  maxRearmCount: number,
): boolean {
  const cooldownDeadline = Temporal.Now.instant().subtract({ milliseconds: rearmCooldownMs });
  return (
    Temporal.Instant.compare(state.updatedAt, cooldownDeadline) <= 0 &&
    state.rearmCount < maxRearmCount
  );
}

export type ConsumerCursor = {
  readonly lastProcessedEventId: bigint;
  readonly pendingGaps: readonly PendingGapEntry[];
};

// Blocking FOR UPDATE (not SKIP LOCKED): callers of this one need to actually
// wait for the dispatcher's own turn to finish, not skip past it, so their
// read of the already-applied cursor is guaranteed to be up to date rather
// than possibly stale.
export async function selectConsumerCursorForUpdate(
  db: DbRunner,
  name: string,
  instanceId: string,
): Promise<ConsumerCursor | undefined> {
  const rawState = await selectConsumerForUpdate(db, name, instanceId);
  if (!rawState) return undefined;
  const state = toStateRow(rawState);
  return { lastProcessedEventId: state.lastProcessedEventId, pendingGaps: state.pendingGaps };
}

// Read-only pre-check run once per doPass, before any consumer's turn opens
// a transaction (event-dispatcher-turns.ts's doPass/isGated). Keyed like
// consumerBackoff/inFlightTurns: `${name}:${instanceId}`. Consumers not
// provably idle (missing row, dead, pending gaps, or an event past cursor)
// simply don't appear in the result — the caller falls through to the
// existing acquireConsumerState/FOR UPDATE SKIP LOCKED path unchanged.
//
// Race: an event that commits between this query and the next tick CAN
// make this snapshot stale — that's expected, not a bug. What it can't do
// is get silently lost: the append fires NOTIFY (or the next poll tick
// fires regardless), triggering a fresh doPass. That pass's own pre-check
// sees the new head id and excludes the consumer from "idle"; a new
// pending_gap only ever gets created when a later turn's fetch (id > the
// old cursor) walks past the row that committed late, and this same
// pre-check reads pending_gaps live on every pass, so it observes that gap
// too. In short: this can under-report idleness for one tick, never
// over-report it.
//
// Observability: an idle turn opens no events.consumer.pass span (so no
// consumer.skip_reason either, including for a disabled consumer with nothing
// pending); the dispatcher counts it in
// kumiko_event_consumer_pass_skipped_total{reason="idle"} instead.
export async function selectIdleConsumerKeys(
  db: DbConnection,
  pairs: ReadonlyArray<{ readonly name: string; readonly instanceId: string }>,
): Promise<ReadonlySet<string>> {
  if (pairs.length === 0) return new Set();
  const names = pairs.map((p) => p.name);
  const instanceIds = pairs.map((p) => p.instanceId);
  const idlePairs = await selectProvablyIdleConsumerPairs(
    db,
    names,
    instanceIds,
    ConsumerStatuses.dead,
  );
  return new Set(idlePairs.map((p) => `${p.name}:${p.instanceId}`));
}

// Shared pre-registration: one row per (consumer, shard), cursor = 0,
// status = idle. Shared-delivery consumers use SHARED_INSTANCE_SENTINEL;
// per-instance consumers use the dispatcher's instanceId. Idempotent
// under restart and concurrent start-calls via ON CONFLICT DO NOTHING
// on the composite PK — never clobbers an existing cursor.
export async function preRegisterConsumers(
  db: DbConnection,
  consumers: readonly EventConsumer[],
  dispatcherInstanceId: string | undefined,
): Promise<void> {
  for (const consumer of consumers) {
    const instanceId = consumerInstanceId(consumer, dispatcherInstanceId);
    await insertConsumerIfAbsent(db, consumer.name, instanceId, consumer.startFrom);
  }
}

// Resolve the instance_id column value for one consumer on this dispatcher.
// Shared stays at the sentinel; per-instance rides the dispatcher's id.
// Throws when a per-instance consumer is registered without an instanceId
// — missing at boot is the sharp-edge to catch, not at first delivery.
export function consumerInstanceId(
  consumer: EventConsumer,
  dispatcherInstanceId: string | undefined,
): string {
  if (consumer.delivery !== "per-instance") return SHARED_INSTANCE_SENTINEL;
  if (!dispatcherInstanceId) {
    throw new Error(
      `EventConsumer "${consumer.name}" has delivery="per-instance" but the dispatcher was created without an instanceId — ` +
        `pass EventDispatcherOptions.instanceId (typically from ServerOptions.instanceId / KUMIKO_INSTANCE_ID).`,
    );
  }
  return dispatcherInstanceId;
}

// Mark the consumer row as "processing" for ops visibility. The SKIP LOCKED
// lock already guarantees single-writer semantics; this is purely
// informational (and resets on commit to idle/dead via persistConsumerOutcome).
export async function markProcessing(tx: DbTx, name: string, instanceId: string): Promise<void> {
  await markConsumerProcessing(tx, name, instanceId);
}

export type PersistedConsumerOutcome = DeliveryOutcome & {
  readonly pendingGaps: readonly PendingGapEntry[];
};

export async function persistConsumerOutcome(
  tx: DbTx,
  name: string,
  instanceId: string,
  outcome: PersistedConsumerOutcome,
): Promise<void> {
  await updateConsumerDeliveryOutcome(tx, name, instanceId, outcome);
}
