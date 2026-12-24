import type { Meter, Span } from "@cosmicdrift/kumiko-types/observability";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DbTx } from "../db/connection.ts";
import {
  recordConsumerPassFailure,
  selectSnapshotXmax,
  selectSnapshotXmin,
} from "../db/queries/event-consumer.ts";
import { selectEventsHeadId } from "../db/queries/event-store.ts";
import type { createFallbackLogger } from "../logging/utils.ts";
import { getFallbackTracer } from "../observability/fallback.ts";
import {
  emitEventConsumerPassOutcome,
  emitEventConsumerRearmExhausted,
} from "../observability/standard-metrics.ts";
import {
  acquireConsumerState,
  consumerInstanceId,
  markProcessing,
  persistConsumerOutcome,
} from "./event-consumer-row.ts";
import type { PendingGapEntry } from "./event-consumer-state.ts";
import {
  type ConsumerStateRow,
  type DeliveryOutcome,
  deliverConsumerTurn,
  emitConsumerLagMetrics,
  fetchPendingEvents,
  pendingFetchLimit,
} from "./event-dispatcher-delivery.ts";
import type { EventConsumer, EventDispatcherOptions } from "./event-dispatcher-types.ts";
import {
  mergeContiguousGapRanges,
  partitionBurntGaps,
  splitRangeExcludingIds,
  toIdRanges,
} from "./pending-gap-ranges.ts";

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_REARM_COOLDOWN_MS = 5 * 60_000;
const DEFAULT_MAX_REARM_COUNT = 3;
const DEFAULT_MAX_PENDING_GAP_RANGES = 2_000;
const PENDING_GAPS_WARN_THRESHOLD = 1000;
// Backoff for a consumer whose pass THREW (infra failure, not a poisoned event): doubles per
// consecutive failure and is capped, so a stuck consumer is still retried within a minute.
const PASS_FAILURE_BASE_BACKOFF_MS = 1_000;
const PASS_FAILURE_MAX_BACKOFF_MS = 60_000;

export const DEFAULT_BATCH_SIZE = 200;

export type PassHead = { value: bigint | undefined };
export type ConsumerTurnResult = { processed: number; failed: number };

export type ConsumerPassDeps = {
  readonly options: EventDispatcherOptions;
  readonly meter: Meter;
  readonly log: ReturnType<typeof createFallbackLogger>;
  readonly consumerBackoff: Map<string, { consecutiveFailures: number; retryAtMs: number }>;
  // Once-per-process dedup of the ops signals; a restarted process reporting again is wanted.
  readonly reportedDeadConsumers: Set<string>;
  readonly reportedLargeGapSets: Set<string>;
};

type TurnSubject = ConsumerPassDeps & {
  readonly consumer: EventConsumer;
  readonly instanceId: string;
  // `${consumer}:${instanceId}`
  readonly key: string;
  readonly passHead: PassHead;
  readonly span: Span;
  // Written inside the transaction; still read after it rolled back.
  readonly progress: ConsumerTurnResult & { cursorBeforePass?: bigint };
};

// A long-running writer transaction pins the cluster-wide xmin, so rolled-back appends
// (each burns a sequence id) accumulate as gaps and every turn ships them all to the fetch.
function warnOnceOnLargeGapSet(
  { key, consumer, log, reportedLargeGapSets }: TurnSubject,
  count: number,
): void {
  // skip: below the warn threshold, or already reported once for this consumer instance
  if (count <= PENDING_GAPS_WARN_THRESHOLD || reportedLargeGapSets.has(key)) return;
  reportedLargeGapSets.add(key);
  log.error(
    `${consumer.name} tracks ${count} pending gap ranges (> ${PENDING_GAPS_WARN_THRESHOLD}); ` +
      `a long-running write transaction is probably holding back the snapshot xmin`,
  );
}

// New gaps are ranges between consecutive fetched ids, so a huge id jump (retention prune)
// costs one entry, not one per missing id. Their xmax is read after the fetch; any later read
// is only more conservative, so it is fetched lazily.
async function nextPendingGaps(
  tx: DbTx,
  input: {
    readonly oldCursor: bigint;
    readonly fetchedIds: readonly bigint[];
    readonly survivingGaps: readonly PendingGapEntry[];
    readonly outcome: DeliveryOutcome;
  },
) {
  const { oldCursor, outcome } = input;
  // An id still fetched but unresolved (halt-on-poison stopped before it) stays put: it is
  // below the cursor, so only pending_gaps will ever retry it.
  const keptGaps = input.survivingGaps.flatMap((gap) =>
    splitRangeExcludingIds(gap, outcome.resolvedPendingIds),
  );
  const newWindowIds = input.fetchedIds.filter((id) => id > oldCursor && id <= outcome.cursor);
  const newGapBounds = newWindowIds.flatMap((id, index) => {
    const previous = newWindowIds[index - 1] ?? oldCursor;
    return id > previous + 1n ? [[previous + 1n, id - 1n] as const] : [];
  });
  // Held ids are visible rows, so partitionBurntGaps never burns them; xmax only keeps
  // the entry shape uniform.
  const bounds = [...newGapBounds, ...outcome.heldNewIds.map((id) => [id, id] as const)];
  const xmax = bounds.length > 0 ? await selectSnapshotXmax(tx) : "";
  const newGaps = bounds.map(([from, to]) => ({
    from: from.toString(),
    to: to.toString(),
    xmax,
  }));
  return mergeContiguousGapRanges([...keptGaps, ...newGaps]);
}

// The new events past the cursor plus those in pending gaps, and which gaps are burnt.
async function fetchTurnBatch(
  tx: DbTx,
  { consumer, options }: TurnSubject,
  state: ConsumerStateRow,
) {
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const oldCursor = state.lastProcessedEventId;
  const { pendingGaps } = state;
  // xmin BEFORE the fetch: a range is provably burnt only once this has
  // passed the xmax recorded with it. Only needed when ranges exist.
  const xminNow = pendingGaps.length > 0 ? await selectSnapshotXmin(tx) : "0";
  const pendingRanges = toIdRanges(pendingGaps);
  const pendingLimit = pendingFetchLimit(consumer, batchSize);
  const events = await fetchPendingEvents(tx, oldCursor, batchSize, pendingRanges, pendingLimit);
  const pendingFetchedIds = events.filter((e) => e.id <= oldCursor).map((e) => e.id);
  // Burnt: no visible id this turn, the fetch is proven to have covered the range (the pending
  // LIMIT can cut it off early), and xmin passed its recorded xmax — every xact that could
  // still produce a row has finished without one ever appearing.
  const { burnt, surviving } = partitionBurntGaps(
    pendingGaps,
    pendingFetchedIds,
    pendingFetchedIds.length === pendingLimit,
    xminNow,
  );
  return { events, burnt, surviving, pendingRanges, pendingLimit };
}

async function deliverAndPersist(tx: DbTx, turn: TurnSubject, state: ConsumerStateRow) {
  const { consumer, instanceId, passHead, progress, options, meter } = turn;
  const oldCursor = state.lastProcessedEventId;
  progress.cursorBeforePass = oldCursor;
  const { events, burnt, surviving, pendingRanges, pendingLimit } = await fetchTurnBatch(
    tx,
    turn,
    state,
  );
  // The idle pre-check keeps the common idle case out of this transaction; an empty fetch here
  // means it could not prove idleness. Skipping the writes does not undo the row lock.
  if (events.length === 0 && burnt.length === 0) {
    turn.span.setAttribute("consumer.skip_reason", "no_pending_events");
    // skip: nothing to deliver and no burnt gap to clean up
    return;
  }
  await markProcessing(tx, consumer.name, instanceId);

  const { deliverable, outcome } = await deliverConsumerTurn({
    tx,
    consumer,
    events,
    state,
    context: options.context,
    maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    pendingRanges,
    pendingLimit,
    pendingGapCount: surviving.length,
    maxPendingGapRanges: options.maxPendingGapRanges ?? DEFAULT_MAX_PENDING_GAP_RANGES,
  });
  progress.processed = outcome.processed;
  progress.failed = outcome.failed;

  const nextGaps = await nextPendingGaps(tx, {
    oldCursor,
    fetchedIds: deliverable.map((e) => e.id),
    survivingGaps: surviving,
    outcome,
  });
  warnOnceOnLargeGapSet(turn, nextGaps.length);
  await persistConsumerOutcome(tx, consumer.name, instanceId, {
    ...outcome,
    pendingGaps: nextGaps,
  });
  passHead.value ??= await selectEventsHeadId(tx);
  emitConsumerLagMetrics(
    meter,
    consumer.name,
    instanceId,
    outcome.cursor,
    passHead.value,
    nextGaps.length,
  );
}

async function runTurnTransaction(tx: DbTx, turn: TurnSubject) {
  const { consumer, instanceId, key, options, reportedDeadConsumers } = turn;
  const acquired = await acquireConsumerState(
    tx,
    consumer.name,
    instanceId,
    options.rearmCooldownMs ?? DEFAULT_REARM_COOLDOWN_MS,
    options.maxRearmCount ?? DEFAULT_MAX_REARM_COUNT,
  );
  if (acquired.skip === null) {
    // Also after a successful auto-rearm: a future exhaustion must be reported again.
    reportedDeadConsumers.delete(key);
    await deliverAndPersist(tx, turn, acquired.state);
    // skip: the turn was acquired and delivered
    return;
  }
  // Another instance holds the lock, or the consumer is disabled/dead.
  turn.span.setAttribute("consumer.skip_reason", acquired.skip);
  if (acquired.skip === "dead" && acquired.rearmExhausted && !reportedDeadConsumers.has(key)) {
    reportedDeadConsumers.add(key);
    emitEventConsumerRearmExhausted(turn.meter, { consumer: consumer.name, instanceId });
  }
}

// The whole pass rolled back, so attempts/last_error are stuck at their pre-pass values: record
// the failure in its OWN transaction. Best-effort, it must never take down the dispatcher.
async function recordPassFailure(turn: TurnSubject, message: string): Promise<void> {
  const { consumer, instanceId, progress, options, log } = turn;
  try {
    await options.db.begin(async (tx: DbTx) => {
      await recordConsumerPassFailure(
        tx,
        consumer.name,
        instanceId,
        message,
        progress.cursorBeforePass,
      );
    });
  } catch (persistErr) {
    log.error(
      `${consumer.name} failed to persist pass-failure state: ${errorMessageOf(persistErr)}`,
    );
  }
}

export async function processConsumer(
  deps: ConsumerPassDeps,
  consumer: EventConsumer,
  passHead: PassHead,
): Promise<ConsumerTurnResult> {
  const { options, meter, log } = deps;
  const instanceId = consumerInstanceId(consumer, options.instanceId);
  const key = `${consumer.name}:${instanceId}`;
  const progress: TurnSubject["progress"] = { processed: 0, failed: 0 };
  const tracer = options.tracer ?? getFallbackTracer();
  const span = tracer.startSpan("events.consumer.pass", {
    attributes: { "consumer.name": consumer.name, "consumer.instance_id": instanceId },
  });
  const turn = { ...deps, consumer, instanceId, key, passHead, progress, span };
  try {
    await options.db.begin((tx: DbTx) => runTurnTransaction(tx, turn));
    if (progress.processed > 0 && consumer.afterTurnCommit !== undefined) {
      try {
        await consumer.afterTurnCommit();
      } catch (hookErr) {
        log.error(`${consumer.name} afterTurnCommit failed: ${errorMessageOf(hookErr)}`);
      }
    }
    // The next unrelated outage gets its own fresh delay.
    deps.consumerBackoff.delete(key);
    emitEventConsumerPassOutcome(
      meter,
      { consumer: consumer.name, instanceId },
      progress.processed,
      progress.failed,
    );
    span.setAttribute("consumer.processed", progress.processed);
    span.setAttribute("consumer.failed", progress.failed);
    span.setStatus(progress.failed === 0 ? "ok" : "error");
  } catch (e) {
    // Handler errors are caught in delivery and surface via `failed`; this is infrastructure.
    // One consumer's outage must not stall the others, but it must be visible.
    const message = errorMessageOf(e);
    log.error(`${consumer.name} pass failed: ${message}`);
    span.setStatus("error", message);
    await recordPassFailure(turn, message);
    const consecutiveFailures = (deps.consumerBackoff.get(key)?.consecutiveFailures ?? 0) + 1;
    const delayMs = Math.min(
      PASS_FAILURE_BASE_BACKOFF_MS * 2 ** (consecutiveFailures - 1),
      PASS_FAILURE_MAX_BACKOFF_MS,
    );
    deps.consumerBackoff.set(key, { consecutiveFailures, retryAtMs: Date.now() + delayMs });
  } finally {
    span.end();
  }
  return { processed: progress.processed, failed: progress.failed };
}
