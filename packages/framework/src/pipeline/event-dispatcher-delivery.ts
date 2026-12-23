/// <reference types="temporal-polyfill/global" preserve="true" />

import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { requestContext } from "../api/request-context.ts";
import type { RequestContextData } from "../api/request-context-internals.ts";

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
import {
  type PendingIdRange,
  selectPendingAndNewEventRows,
  selectTenantIdsInRangesAbove,
} from "../db/queries/event-store.ts";
import { coerceRow } from "../db/query.ts";
import { extractTableInfo } from "../db/table-info.ts";
import { qnScope } from "../engine/qualified-name.ts";
import type { AppContext } from "../engine/types/index.ts";
import { EventVersionAheadError } from "../event-store/errors.ts";
import { eventsTable, type StoredEvent } from "../event-store/index.ts";
import { toStoredEvent as rowToStoredEvent } from "../event-store/row-to-stored-event.ts";
import { getFallbackMeter } from "../observability/fallback.ts";
import {
  emitDispatcherError,
  emitEventConsumerLag,
  emitEventConsumerPendingGaps,
} from "../observability/standard-metrics.ts";

import {
  ConsumerStatuses,
  eventConsumerStateTable,
  type PendingGapEntry,
  SHARED_INSTANCE_SENTINEL,
} from "./event-consumer-state.ts";
import type { BatchTurnControl, ConsumerTurn, EventConsumer } from "./event-dispatcher-types.ts";
import { parseWriteOrigin } from "./write-origin.ts";

// Fails closed without throwing: a throw would poison the event for every consumer.
const UNPARSEABLE_STORED_WRITE_ORIGIN = {
  rootHandler: "<unknown>",
  anonymousRoot: true,
  publicIntake: false,
} as const;

// Per-consumer pass mechanics: acquire the state row, fetch pending events,
// hand them to the consumer's handler in order, persist the outcome. Split
// out of event-dispatcher.ts so the delivery loop is independently readable
// from the public lifecycle surface (start/stop/runOnce) and the ops
// recovery surface (event-dispatcher-admin.ts).
//
// Free functions (not closures) — every helper takes an explicit `tx`, none
// use the outer dispatcher's closure state.

export type ConsumerStateRowShape = {
  readonly name: string;
  readonly instanceId: string;
  readonly lastProcessedEventId: bigint;
  readonly status: string;
  readonly attempts: number;
  readonly rearmCount: number;
  readonly pendingGaps: readonly PendingGapEntry[];
  readonly lastFailedEventId: bigint | null;
  readonly lastError: string | null;
  readonly updatedAt: Temporal.Instant;
};
export type ConsumerStateRow = ConsumerStateRowShape;

export type StoredEventRow = {
  readonly id: bigint;
  readonly aggregateId: string;
  readonly aggregateType: string;
  readonly tenantId: string;
  readonly version: number;
  readonly type: string;
  readonly eventVersion: number;
  readonly payload: Record<string, unknown>;
  readonly metadata: import("../event-store/event-store.ts").EventMetadata;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: string;
};

export type AcquireOutcome =
  | { readonly state: ConsumerStateRow; readonly skip: null }
  | {
      readonly state: null;
      readonly skip: "locked_by_other_instance" | "disabled" | "dead" | "not_registered";
    };

// Lock the consumer's state row with SKIP LOCKED. Strict: no in-tx bootstrap.
// The row must exist — start() pre-registers every consumer up front so
// prune (event-retention) sees their cursors as soon as the process is up,
// closing the race where a lazy-bootstrapped consumer's cursor is absent
// during prune and its events are silently deleted.
//
// skip="not_registered" signals a row-missing-despite-start condition.
// Production shouldn't hit this — it means either start() wasn't called
// (runOnce() guards against that) or the state row was deleted externally
// (a test TRUNCATE without subsequent ensureRegistered(), or an operator
// intervention). Skipping quietly preserves the dispatcher's other
// consumers and surfaces the issue via the metrics pass-outcome.
export async function acquireConsumerState(
  tx: DbTx,
  name: string,
  instanceId: string,
  rearmCooldownMs: number,
  maxRearmCount: number,
): Promise<AcquireOutcome> {
  const rawState = await selectConsumerForUpdateSkipLocked(tx, name, instanceId);

  if (!rawState) {
    // Either the row never existed (no pre-reg, no ensureRegistered) or
    // another instance currently holds the lock with SKIP LOCKED filtering
    // us out. We can't distinguish here in a single query, so return
    // "not_registered" — ops sees a skip-reason instead of silent delivery
    // loss. Under normal operation (start() called, no external tampering)
    // this path is never taken.
    return { state: null, skip: "not_registered" };
  }

  const state = coerceRow<ConsumerStateRow>(rawState, extractTableInfo(eventConsumerStateTable));

  if (state.status === ConsumerStatuses.disabled) return { state: null, skip: "disabled" };
  if (state.status === ConsumerStatuses.dead) {
    // Bounded auto-revival: a transient failure (e.g. a Meilisearch blip)
    // shouldn't need an operator to notice and run restartConsumer() once
    // the cause is long gone. Cooldown since the last write (the death or
    // a prior re-arm) gates the retry; maxRearmCount stops a poison event
    // from looping forever (re-arm → same event fails → dead → re-arm →
    // ...) — after the cap it stays dead until a human intervenes.
    const cooldownDeadline = Temporal.Now.instant().subtract({
      milliseconds: rearmCooldownMs,
    });
    const cooldownElapsed = Temporal.Instant.compare(state.updatedAt, cooldownDeadline) <= 0;
    if (cooldownElapsed && state.rearmCount < maxRearmCount) {
      const rearmed = await rearmDeadConsumer(tx, name, instanceId);
      const rearmedState =
        rearmed && coerceRow<ConsumerStateRow>(rearmed, extractTableInfo(eventConsumerStateTable));
      if (rearmedState) return { state: rearmedState, skip: null };
    }
    // Caller (event-dispatcher.ts's processConsumer) emits
    // kumiko_event_consumer_rearm_exhausted_total once per (consumer,
    // instance) transition into this branch — it has the process-lifetime
    // state to dedupe across poll passes that this pure function doesn't.
    return { state: null, skip: "dead" };
  }
  return { state, skip: null };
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
  const state = coerceRow<ConsumerStateRow>(rawState, extractTableInfo(eventConsumerStateTable));
  return { lastProcessedEventId: state.lastProcessedEventId, pendingGaps: state.pendingGaps };
}

// Read-only pre-check run once per doPass, before any consumer's turn opens
// a transaction (event-dispatcher.ts's doPass/runConsumerTurn). Keyed like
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

// `pendingRanges` are id ranges below `cursor` the consumer is still
// watching as gaps (invisible on an earlier turn — see event-dispatcher.ts's
// processConsumer). Fetching them alongside the plain `id > cursor` window
// means a row that committed late becomes visible and deliverable the next
// time this consumer's turn runs, instead of being permanently skipped.
export async function fetchPendingEvents(
  tx: DbTx,
  cursor: bigint,
  batchSize: number,
  pendingRanges: readonly PendingIdRange[] = [],
  pendingLimit: number = batchSize,
): Promise<ReadonlyArray<StoredEventRow>> {
  const rawRows = await selectPendingAndNewEventRows(
    tx,
    cursor,
    pendingRanges,
    batchSize,
    pendingLimit,
  );
  const info = extractTableInfo(eventsTable);
  return rawRows.map((row) => coerceRow<StoredEventRow>(row, info));
}

// Pending ids of a batch consumer get at most half the batch: a batch handler that keeps
// holding events must not starve every newer event of the consumer. Per-event consumers never
// hold, so their pending ids are late commits that drain on their own and keep the full batch.
export function pendingFetchLimit(consumer: EventConsumer, batchSize: number): number {
  if (!consumer.batchHandler) return batchSize;
  return Math.max(1, Math.floor(batchSize / 2));
}

// When the pending part of a batch consumer's fetch was capped, newer events of a tenant with
// pending events left out of it are withheld this turn; they fall between delivered ids and so
// become pending gaps themselves. No consumer sees a tenant's event before an older one it is
// still holding.
async function withholdNewEventsOfTenantsWithUnfetchedPending(
  tx: DbTx,
  consumer: EventConsumer,
  events: ReadonlyArray<StoredEventRow>,
  cursor: bigint,
  pendingRanges: readonly PendingIdRange[],
  pendingLimit: number,
): Promise<ReadonlyArray<StoredEventRow>> {
  if (!consumer.batchHandler) return events;
  const pendingIds = events.filter((event) => event.id <= cursor).map((event) => event.id);
  const lastPendingId = pendingIds.at(-1);
  if (lastPendingId === undefined || pendingIds.length < pendingLimit) {
    return events;
  }
  const tenantsLeftOut = await selectTenantIdsInRangesAbove(tx, pendingRanges, lastPendingId);
  if (tenantsLeftOut.size === 0) return events;
  return events.filter((event) => event.id <= cursor || !tenantsLeftOut.has(event.tenantId));
}

export type DeliveryOutcome = {
  readonly cursor: bigint;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly deadLettered: boolean;
  readonly processed: number;
  readonly failed: number;
  // The event whose handler threw and halted this pass; null when nothing failed.
  readonly failedEventId: bigint | null;
  // Which of the *pending* ids in `events` (id <= the cursor this delivery
  // started from) got resolved this pass — delivered or skip-applied. The
  // caller (event-dispatcher.ts) splits exactly these out of pending_gaps;
  // everything else in the input batch was a "new" row past the old cursor.
  readonly resolvedPendingIds: readonly bigint[];
  // Ids past the starting cursor the batch handler held for a later turn. The cursor moves over
  // them, so the caller must add them to pending_gaps; held pending ids simply stay there.
  readonly heldNewIds: readonly bigint[];
  // Every held event of the pass was only waiting out a backoff: no handler call hit the failing
  // dependency, so the pass says nothing about whether it recovered.
  readonly heldOnlyWhileBackingOff?: boolean;
};

// Deliver events to the consumer's handler in events.id order, or — when
// the consumer wires a batchHandler — through it in one call first. Halt-
// on-poison: a throw breaks the per-event loop, the cursor stays at the
// last successful event, and attempts climb. At the consumer's
// effectiveMaxAttempts (errorPolicy.maxAttempts ?? maxAttempts) the caller
// persists status="dead" and the consumer is parked until ops intervenes
// (see restartConsumer / skipPoisonEvent). A batch that throws falls back
// to the same per-event loop for the same events — the batch failure
// itself does not bump attempts, only a per-event failure does.
export async function deliverEvents(
  consumer: EventConsumer,
  events: ReadonlyArray<StoredEventRow>,
  context: AppContext,
  maxAttempts: number,
  state: ConsumerStateRow,
  turn?: ConsumerTurn,
): Promise<DeliveryOutcome> {
  const startCursor = state.lastProcessedEventId;
  let cursor = startCursor;
  let attempts = state.attempts;
  let lastError: string | null = state.lastError ?? null;
  let deadLettered = false;
  const effectiveMaxAttempts = consumer.errorPolicy?.maxAttempts ?? maxAttempts;
  let processed = 0;
  let failed = 0;
  let failedEventId: bigint | null = null;
  const resolvedPendingIds: bigint[] = [];

  // A pending row sits below startCursor: it resolves its gap but never moves
  // the cursor backward. ORDER BY id walks all pending rows first.
  const resolve = (id: bigint): void => {
    if (id > cursor) cursor = id;
    if (id <= startCursor) resolvedPendingIds.push(id);
    attempts = 0;
    lastError = null;
  };

  if (consumer.batchHandler && events.length > 0) {
    const batch = await tryApplyBatch(consumer, events, context);
    if (batch.applied) return outcomeOfAppliedBatch(events, state, batch);
    // fall through to the per-event loop below; the batch failure itself
    // does NOT bump attempts — only a per-event failure does.
  }

  for (const row of events) {
    try {
      await applyEvent(consumer, row, context, turn);
      resolve(row.id);
      processed += 1;
    } catch (e) {
      const errMessage = e instanceof Error ? e.message : String(e);
      failed += 1;
      // A newer-schema event must be held even by a skipping consumer, else it is lost until a rebuild.
      if (consumer.errorPolicy?.skipApplyErrors && !(e instanceof EventVersionAheadError)) {
        reportSkippedEvent(consumer, row.id, e, errMessage, context);
        resolve(row.id);
        continue;
      }
      lastError = errMessage;
      failedEventId = row.id;
      // A newer-schema event on a pod still running the old release: dead-lettering would park
      // the consumer for a rollout that fixes itself, so it waits without burning attempts.
      if (isHeldWithoutAttempt(consumer, row.id, e, context)) break;
      attempts += 1;
      if (attempts >= effectiveMaxAttempts) deadLettered = true;
      break;
    }
  }

  return {
    cursor,
    attempts,
    lastError,
    deadLettered,
    processed,
    failed,
    failedEventId,
    resolvedPendingIds,
    heldNewIds: [],
  };
}

// Only a batch consumer that holds events can pile up pending gaps faster than they burn: a
// tenant stuck for days leaves one range per run of its events between other tenants' events.
// Past the limit the consumer takes no new events, so the set cannot grow, and a pass that
// delivers nothing counts as a failed attempt. That ends in the existing dead, rearm and
// rearm-exhausted path instead of an unbounded cursor row; every tenant then waits.
function isIntakePausedByPendingGapLimit(
  consumer: EventConsumer,
  pendingGapCount: number,
  maxPendingGapRanges: number,
): boolean {
  return consumer.batchHandler !== undefined && pendingGapCount >= maxPendingGapRanges;
}

// Skipping the first held event frees one range only and the next pass is back at the limit,
// so the message points at the held tenant, whose index has to be fixed.
function escalateIntakePausedOutcome(
  outcome: DeliveryOutcome,
  state: ConsumerStateRow,
  deliverable: ReadonlyArray<StoredEventRow>,
  pendingGapCount: number,
  maxPendingGapRanges: number,
  effectiveMaxAttempts: number,
): DeliveryOutcome {
  const firstHeld = outcome.failedEventId ?? state.lastFailedEventId;
  const heldTenant = deliverable.find((event) => event.id === firstHeld)?.tenantId ?? "unknown";
  const lastError =
    `${pendingGapCount} pending gap ranges reached the limit of ${maxPendingGapRanges}; ` +
    `no new events are taken until the held events of tenant ${heldTenant} drain ` +
    `(first held event ${firstHeld ?? "unknown"})`;
  if (outcome.processed > 0 || outcome.heldOnlyWhileBackingOff) return { ...outcome, lastError };
  const attempts = state.attempts + 1;
  return {
    ...outcome,
    attempts,
    lastError,
    failedEventId: firstHeld,
    deadLettered: attempts >= effectiveMaxAttempts,
  };
}

export type ConsumerTurnInput = {
  readonly tx: DbTx;
  readonly consumer: EventConsumer;
  readonly events: ReadonlyArray<StoredEventRow>;
  readonly state: ConsumerStateRow;
  readonly context: AppContext;
  readonly maxAttempts: number;
  readonly pendingRanges: readonly PendingIdRange[];
  readonly pendingLimit: number;
  readonly pendingGapCount: number;
  readonly maxPendingGapRanges: number;
};

export async function deliverConsumerTurn(input: ConsumerTurnInput): Promise<{
  readonly deliverable: ReadonlyArray<StoredEventRow>;
  readonly outcome: DeliveryOutcome;
}> {
  const { tx, consumer, events, state, context, maxAttempts } = input;
  const cursor = state.lastProcessedEventId;
  const intakePaused = isIntakePausedByPendingGapLimit(
    consumer,
    input.pendingGapCount,
    input.maxPendingGapRanges,
  );
  const withheld = await withholdNewEventsOfTenantsWithUnfetchedPending(
    tx,
    consumer,
    events,
    cursor,
    input.pendingRanges,
    input.pendingLimit,
  );
  const deliverable = intakePaused ? withheld.filter((event) => event.id <= cursor) : withheld;
  const delivered: DeliveryOutcome =
    deliverable.length > 0
      ? await deliverEvents(consumer, deliverable, context, maxAttempts, state, { tx })
      : {
          cursor,
          attempts: state.attempts,
          lastError: state.lastError,
          deadLettered: false,
          processed: 0,
          failed: 0,
          failedEventId: state.lastFailedEventId,
          resolvedPendingIds: [],
          heldNewIds: [],
        };
  const outcome = intakePaused
    ? escalateIntakePausedOutcome(
        delivered,
        state,
        deliverable,
        input.pendingGapCount,
        input.maxPendingGapRanges,
        consumer.errorPolicy?.maxAttempts ?? maxAttempts,
      )
    : delivered;
  return { deliverable, outcome };
}

// Held rows count as failed and leave lastError set, but the cursor still moves past them:
// the caller turns the new ones into pending gaps.
function outcomeOfAppliedBatch(
  events: ReadonlyArray<StoredEventRow>,
  state: ConsumerStateRow,
  batch: Extract<BatchApplyResult, { applied: true }>,
): DeliveryOutcome {
  const startCursor = state.lastProcessedEventId;
  const isHeld = (row: StoredEventRow): boolean => batch.held.has(String(row.id));
  const deliveredIds = events.filter((row) => !isHeld(row)).map((row) => row.id);
  const heldIds = events.filter(isHeld).map((row) => row.id);
  const newIds = events.map((row) => row.id).filter((id) => id > startCursor);
  const anyDelivered = deliveredIds.length > 0;
  let lastError: string | null = anyDelivered ? null : (state.lastError ?? null);
  const failedEventId = heldIds[0] ?? null;
  const failedReason =
    failedEventId === null ? undefined : batch.heldReasons.get(String(failedEventId));
  if (failedReason !== undefined) lastError = failedReason;
  return {
    cursor: newIds.at(-1) ?? startCursor,
    attempts: anyDelivered ? 0 : state.attempts,
    lastError,
    deadLettered: false,
    processed: deliveredIds.length,
    failed: heldIds.length,
    failedEventId,
    resolvedPendingIds: deliveredIds.filter((id) => id <= startCursor),
    heldNewIds: heldIds.filter((id) => id > startCursor),
    heldOnlyWhileBackingOff: heldIds.length > 0 && !batch.anyHoldAfterAttempt,
  };
}

// Shared requestContext scope for one apply — event-derived fields
// (correlationId, causationId, writeOrigin) come from `causationSource`;
// applyEvent uses the event itself, applyBatch uses the LAST event of the
// turn (see applyBatch for why). requestId falls back to a fresh id
// because the dispatcher runs outside any HTTP request (background poll),
// and a stable log-correlation handle is still useful for debugging.
// An event this apply writes is attributed to the consumer, not
// to whatever wrote the triggering event; causationId already links back.
function buildConsumerRequestScope(
  consumer: EventConsumer,
  causationSource: StoredEvent,
): RequestContextData {
  const correlationId = causationSource.metadata.correlationId ?? requestContext.generateId();
  const causationId = String(causationSource.id);
  const requestId = requestContext.generateId();
  // The job-trigger consumer's handleEvent stamps event-triggered jobs from this.
  const rawStoredWriteOrigin = causationSource.metadata.writeOrigin;
  const writeOrigin =
    rawStoredWriteOrigin === undefined
      ? undefined
      : (parseWriteOrigin(rawStoredWriteOrigin) ?? UNPARSEABLE_STORED_WRITE_ORIGIN);
  return {
    requestId,
    correlationId,
    causationId,
    handler: consumer.name,
    feature: consumer.featureName ?? qnScope(consumer.name),
    writeOrigin,
    ...(consumer.irreversibleWithoutEntryHandler && {
      irreversibleWithoutEntryHandler: consumer.irreversibleWithoutEntryHandler,
    }),
  };
}

async function applyEvent(
  consumer: EventConsumer,
  row: StoredEventRow,
  context: AppContext,
  turn?: ConsumerTurn,
): Promise<void> {
  const stored = rowToStoredEvent(row);
  await requestContext.run(buildConsumerRequestScope(consumer, stored), async () => {
    await consumer.handler(stored, context, turn);
  });
}

// Runs the consumer's batchHandler for the whole turn under one
// requestContext scope, attempted before the per-event loop. Returns
// false on failure instead of rethrowing — the caller falls back to
// per-event delivery for the exact same events, so a batch failure must
// not itself count as an applyEvent failure or bump attempts.
type BatchApplyResult =
  | { readonly applied: false }
  | {
      readonly applied: true;
      readonly held: ReadonlySet<string>;
      // The reason of the first hold per event, so lastError names the event failedEventId points at.
      readonly heldReasons: ReadonlyMap<string, string>;
      readonly anyHoldAfterAttempt: boolean;
    };

async function tryApplyBatch(
  consumer: EventConsumer,
  events: ReadonlyArray<StoredEventRow>,
  context: AppContext,
): Promise<BatchApplyResult> {
  const held = new Set<string>();
  const heldReasons = new Map<string, string>();
  let anyHoldAfterAttempt = false;
  const turn: BatchTurnControl = {
    holdForRetry: (eventIds, reason, options) => {
      for (const id of eventIds) {
        held.add(id);
        if (!heldReasons.has(id)) heldReasons.set(id, reason);
      }
      if (options?.stillBackingOff !== true) anyHoldAfterAttempt = true;
    },
  };
  try {
    await applyBatch(consumer, events, context, turn);
    return { applied: true, held, heldReasons, anyHoldAfterAttempt };
  } catch (e) {
    const errMessage = e instanceof Error ? e.message : String(e);
    context.log?.warn(
      `event-dispatcher: ${consumer.name} batch of ${events.length} failed, falling back to per-event delivery: ${errMessage}`,
    );
    return { applied: false };
  }
}

async function applyBatch(
  consumer: EventConsumer,
  events: ReadonlyArray<StoredEventRow>,
  context: AppContext,
  turn: BatchTurnControl,
): Promise<void> {
  const batchHandler = consumer.batchHandler;
  // skip: deliverEvents only calls this for consumers that wire a batchHandler.
  if (!batchHandler) return;
  const stored = events.map((row) => rowToStoredEvent(row));
  // correlationId/causationId/writeOrigin come from the LAST row — a
  // batch-appended event's causation is attributed to the turn's most
  // recent input, same as chaining N applyEvent calls would leave the
  // requestContext at after the final one.
  const lastStored = stored.at(-1);
  // skip: deliverEvents never calls this with an empty turn.
  if (!lastStored) return;
  await requestContext.run(buildConsumerRequestScope(consumer, lastStored), async () => {
    await batchHandler(stored, context, turn);
  });
}

// Best-effort mode: record the error on the skip counter so ops can alert on
// a spike of skipped events; the consumer stays "idle", not "dead". The
// warn-level log line tells them WHICH events — without it a
// poisoned-then-skipped event is invisible to forensic search.
function reportSkippedEvent(
  consumer: EventConsumer,
  eventId: bigint,
  e: unknown,
  errMessage: string,
  context: AppContext,
): void {
  const errorClass = e instanceof Error ? e.constructor.name : "UnknownError";
  emitDispatcherError(context.meter ?? getFallbackMeter(), { handler: consumer.name, errorClass });
  context.log?.warn(
    `event-dispatcher: ${consumer.name} skipped event ${eventId} (${errorClass}): ${errMessage}`,
  );
}

// A transient failure retries on the next pass without burning attempts. A newer-schema event on a
// pod still running the old release is reported on every retry (log, error counter, lastError), so
// a version that never arrives does not hold the projection silently.
function isHeldWithoutAttempt(
  consumer: EventConsumer,
  eventId: bigint,
  e: unknown,
  context: AppContext,
): boolean {
  if (!(e instanceof EventVersionAheadError)) {
    return consumer.errorPolicy?.isTransientError?.(e) === true;
  }
  emitDispatcherError(context.meter ?? getFallbackMeter(), {
    handler: consumer.name,
    errorClass: e.constructor.name,
  });
  context.log?.warn(
    `event-dispatcher: ${consumer.name} waits on event ${eventId}, it is newer than this release knows (retrying): ${e.message}`,
  );
  return true;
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

// Emitted inside the consumer pass's tx so ops sees a snapshot consistent with the cursor we
// just advanced to; the head is read once per dispatcher pass by the caller.
export function emitConsumerLagMetrics(
  meter: Meter,
  consumerName: string,
  instanceId: string,
  cursor: bigint,
  head: bigint,
  pendingGapRanges: number,
): void {
  const lag = head > cursor ? Number(head - cursor) : 0;
  emitEventConsumerLag(meter, { consumer: consumerName, instanceId }, lag);
  emitEventConsumerPendingGaps(meter, { consumer: consumerName, instanceId }, pendingGapRanges);
}
