/// <reference types="temporal-polyfill/global" preserve="true" />

import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { requestContext } from "../api/request-context.ts";
import type { RequestContextData } from "../api/request-context-internals.ts";

import type { DbTx } from "../db/connection.ts";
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

import type { PendingGapEntry } from "./event-consumer-state.ts";
import type { BatchTurnControl, ConsumerTurn, EventConsumer } from "./event-dispatcher-types.ts";
import { parseWriteOrigin } from "./write-origin.ts";

// Fails closed without throwing: a throw would poison the event for every consumer.
const UNPARSEABLE_STORED_WRITE_ORIGIN = {
  rootHandler: "<unknown>",
  anonymousRoot: true,
  publicIntake: false,
} as const;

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

// `pendingRanges` are id ranges below `cursor` the consumer is still
// watching as gaps (invisible on an earlier turn — see
// event-dispatcher-consumer-pass.ts's processConsumer). Fetching them alongside the plain
// `id > cursor` window means a row that committed late becomes visible and deliverable the next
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
  input: ConsumerTurnInput,
): Promise<ReadonlyArray<StoredEventRow>> {
  const { tx, consumer, events, pendingRanges, pendingLimit } = input;
  if (!consumer.batchHandler) return events;
  const cursor = input.state.lastProcessedEventId;
  const pendingIds = events.filter((event) => event.id <= cursor).map((event) => event.id);
  const lastPendingId = pendingIds.at(-1);
  if (lastPendingId === undefined || pendingIds.length < pendingLimit) return events;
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
  if (consumer.batchHandler && events.length > 0) {
    const batch = await tryApplyBatch(consumer, events, context);
    if (batch.applied) return outcomeOfAppliedBatch(events, state, batch);
    // A failed batch does not bump attempts, only a per-event failure does.
  }

  const startCursor = state.lastProcessedEventId;
  let cursor = startCursor;
  let attempts = state.attempts;
  let lastError: string | null = state.lastError ?? null;
  let deadLettered = false;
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

  for (const row of events) {
    try {
      await applyEvent(consumer, row, context, turn);
      resolve(row.id);
      processed += 1;
    } catch (error) {
      failed += 1;
      const failure = { consumer, eventId: row.id, error, context };
      // A newer-schema event must be held even by a skipping consumer, else it is lost until a rebuild.
      if (consumer.errorPolicy?.skipApplyErrors && !(error instanceof EventVersionAheadError)) {
        reportSkippedEvent(failure);
        resolve(row.id);
        continue;
      }
      lastError = errorMessageOf(error);
      failedEventId = row.id;
      // A newer-schema event on a pod still running the old release: dead-lettering would park
      // the consumer for a rollout that fixes itself, so it waits without burning attempts.
      if (isHeldWithoutAttempt(failure)) break;
      attempts += 1;
      deadLettered = attempts >= effectiveMaxAttempts(consumer, maxAttempts);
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

function effectiveMaxAttempts(consumer: EventConsumer, maxAttempts: number): number {
  return consumer.errorPolicy?.maxAttempts ?? maxAttempts;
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
  deliverable: ReadonlyArray<StoredEventRow>,
  input: ConsumerTurnInput,
): DeliveryOutcome {
  const { consumer, state, pendingGapCount, maxPendingGapRanges } = input;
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
    deadLettered: attempts >= effectiveMaxAttempts(consumer, input.maxAttempts),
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
  const { tx, consumer, state, context, maxAttempts } = input;
  const intakePaused = isIntakePausedByPendingGapLimit(
    consumer,
    input.pendingGapCount,
    input.maxPendingGapRanges,
  );
  const withheld = await withholdNewEventsOfTenantsWithUnfetchedPending(input);
  const deliverable = intakePaused
    ? withheld.filter((event) => event.id <= state.lastProcessedEventId)
    : withheld;
  const delivered =
    deliverable.length > 0
      ? await deliverEvents(consumer, deliverable, context, maxAttempts, state, { tx })
      : outcomeWithoutDelivery(state);
  const outcome = intakePaused
    ? escalateIntakePausedOutcome(delivered, deliverable, input)
    : delivered;
  return { deliverable, outcome };
}

function outcomeWithoutDelivery(state: ConsumerStateRow): DeliveryOutcome {
  return {
    cursor: state.lastProcessedEventId,
    attempts: state.attempts,
    lastError: state.lastError,
    deadLettered: false,
    processed: 0,
    failed: 0,
    failedEventId: state.lastFailedEventId,
    resolvedPendingIds: [],
    heldNewIds: [],
  };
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
  const failedEventId = heldIds[0] ?? null;
  const failedReason =
    failedEventId === null ? undefined : batch.heldReasons.get(String(failedEventId));
  return {
    cursor: newIds.at(-1) ?? startCursor,
    attempts: anyDelivered ? 0 : state.attempts,
    lastError: failedReason ?? (anyDelivered ? null : (state.lastError ?? null)),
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
    context.log?.warn(
      `event-dispatcher: ${consumer.name} batch of ${events.length} failed, falling back to per-event delivery: ${errorMessageOf(e)}`,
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

type ApplyFailure = {
  readonly consumer: EventConsumer;
  readonly eventId: bigint;
  readonly error: unknown;
  readonly context: AppContext;
};

function countApplyError({ consumer, context }: ApplyFailure, errorClass: string): void {
  emitDispatcherError(context.meter ?? getFallbackMeter(), { handler: consumer.name, errorClass });
}

// Best-effort mode: record the error on the skip counter so ops can alert on
// a spike of skipped events; the consumer stays "idle", not "dead". The
// warn-level log line tells them WHICH events — without it a
// poisoned-then-skipped event is invisible to forensic search.
function reportSkippedEvent(failure: ApplyFailure): void {
  const { consumer, eventId, error, context } = failure;
  const errorClass = error instanceof Error ? error.constructor.name : "UnknownError";
  countApplyError(failure, errorClass);
  context.log?.warn(
    `event-dispatcher: ${consumer.name} skipped event ${eventId} (${errorClass}): ${errorMessageOf(error)}`,
  );
}

// A transient failure retries on the next pass without burning attempts. A newer-schema event on a
// pod still running the old release is reported on every retry (log, error counter, lastError), so
// a version that never arrives does not hold the projection silently.
function isHeldWithoutAttempt(failure: ApplyFailure): boolean {
  const { consumer, eventId, error, context } = failure;
  if (!(error instanceof EventVersionAheadError)) {
    return consumer.errorPolicy?.isTransientError?.(error) === true;
  }
  countApplyError(failure, error.constructor.name);
  context.log?.warn(
    `event-dispatcher: ${consumer.name} waits on event ${eventId}, it is newer than this release knows (retrying): ${error.message}`,
  );
  return true;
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
