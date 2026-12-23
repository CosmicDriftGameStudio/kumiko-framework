import { assertNoActiveRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { getFallbackMeter } from "../observability/fallback.ts";
import { SHARED_INSTANCE_SENTINEL } from "./event-consumer-state.ts";
import { createDatabaseSignals } from "./event-dispatcher-connection.ts";
import { preRegisterConsumers } from "./event-dispatcher-delivery.ts";
import { createDispatcherPasses } from "./event-dispatcher-turns.ts";
import type { EventDispatcher, EventDispatcherOptions } from "./event-dispatcher-types.ts";

// Async event-dispatcher — the "AsyncDaemon"-pendant for Kumiko.
//
// Consumers (SSE broadcast, search-index, cross-feature subscribers, and —
// later — async projections) read the events-table via a persistent cursor
// held in kumiko_event_consumers. One row per consumer, one independent
// cursor. A stalled Meili consumer doesn't block SSE; a dead subscription
// doesn't pause the others.
//
// Run loop, per consumer, per pass:
//   1. BEGIN
//   2. SELECT state row FOR UPDATE SKIP LOCKED
//      — multi-instance-safe: if another poller holds the lock, this pass
//        skips this consumer and tries the next. No duplicate delivery.
//   3. SELECT events WHERE id > lastProcessedEventId, PLUS any ranges still
//      tracked in pending_gaps (ids invisible on an earlier turn that may
//      have committed since) — ORDER BY id ASC LIMIT batchSize
//   4. For each event: call the consumer's handler
//        - handler throws → increment attempts, mark status="dead" at
//          maxAttempts, surface lastError, STOP this consumer's pass
//          (later events aren't consumed out-of-order)
//        - handler succeeds → advance cursor, reset attempts
//   5. COMMIT — cursor update + dead-letter flag land atomic
//
// Order guarantee: per-consumer, events are applied in events.id order. We
// don't skip past a failing event — ops has to fix it or mark the consumer
// disabled. This matches Marten's subscription semantics (and EventStoreDB's
// persistent subscriptions): strictly-ordered + halt-on-poison. The one
// exception is a batch handler holding a partition's events for a later turn
// (BatchTurnControl): those move to pending_gaps and are re-delivered first.
// For a batch consumer, pending ids fill at most half a batch; when that cap leaves
// some out, newer events of their tenants wait as pending gaps too, so per tenant the
// order holds. Consumers without a batch handler keep the full batch for pending ids.
//
// Delivery semantics: **at-least-once**. If a handler runs but the cursor
// update fails (crash mid-pass), the same event is delivered again next pass.
// Handlers MUST be idempotent.
//
// This file is the facade: createEventDispatcher() and the pass over all consumers. Turn
// scheduling lives in event-dispatcher-turns.ts, one consumer's transaction in
// event-dispatcher-consumer-pass.ts, the ops recovery surface in event-dispatcher-admin.ts.

const DEFAULT_POLL_MS = 100;
// With LISTEN wired the poll only covers dropped subscriptions and missed NOTIFYs.
const DEFAULT_LISTEN_SAFETY_POLL_MS = 1_000;

// Fail-fast at construction, so a misconfiguration shows in the boot log instead of as a
// preRegister throw much later.
function assertValidInstanceWiring({ consumers, instanceId }: EventDispatcherOptions): void {
  const perInstance = consumers.find((consumer) => consumer.delivery === "per-instance");
  if (perInstance && !instanceId) {
    throw new Error(
      `EventConsumer "${perInstance.name}" has delivery="per-instance" but EventDispatcherOptions.instanceId is missing. ` +
        `Pass ServerOptions.instanceId (defaults to KUMIKO_INSTANCE_ID or a boot-time UUID) when any consumer uses per-instance delivery.`,
    );
  }
  if (instanceId === SHARED_INSTANCE_SENTINEL) {
    throw new Error(
      `EventDispatcherOptions.instanceId cannot equal the reserved sentinel "${SHARED_INSTANCE_SENTINEL}". ` +
        `Pick any other stable string (typically KUMIKO_INSTANCE_ID from the deploy env).`,
    );
  }
}

export function createEventDispatcher(options: EventDispatcherOptions): EventDispatcher {
  const { db, consumers } = options;
  const pollIntervalMs =
    options.pollIntervalMs ?? (options.pgClient ? DEFAULT_LISTEN_SAFETY_POLL_MS : DEFAULT_POLL_MS);
  assertValidInstanceWiring(options);
  const meter = options.meter ?? getFallbackMeter();
  // A standalone dispatcher has no logger on its context; the fallback keeps the failure in pod logs.
  const log = createFallbackLogger("event-dispatcher", options.context.log);
  const signals = createDatabaseSignals({ options, meter, log });

  let running = false;
  // Separate from `running`: stop() leaves the state rows registered, so tests can stop the timer
  // and still drain with runOnce().
  let preRegistered = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const passes = createDispatcherPasses({
    deps: {
      options,
      meter,
      log,
      // A consumer that throws backs off; the turn gate reads what the pass writes.
      consumerBackoff: new Map(),
      reportedDeadConsumers: new Set(),
      reportedLargeGapSets: new Set(),
    },
    signals,
    isRunning: () => running && preRegistered,
  });

  async function ensureRegistered(): Promise<void> {
    await preRegisterConsumers(db, consumers, options.instanceId);
    preRegistered = true;
  }

  return {
    consumers,
    async start() {
      assertNoActiveRowLevelSecurityScope("EventDispatcher");
      // skip: already running, idempotent
      if (running) return;
      running = true;
      // Before the first pass: a prune that runs in between would not see a consumer without a
      // state row and would delete events it has not read.
      await ensureRegistered();
      timer = setInterval(passes.runBackgroundPass, pollIntervalMs);
      await signals.listen(passes.runBackgroundPass);
    },

    async stop() {
      // skip: already stopped, idempotent
      if (!running) return;
      running = false;

      clearInterval(timer ?? undefined);
      timer = null;
      await signals.unlisten();
      await passes.drain();
    },

    ensureRegistered,
    drain: passes.drain,
    withBackgroundPassesPaused: passes.withBackgroundPassesPaused,

    async runOnce() {
      if (!preRegistered) {
        throw new Error(
          "EventDispatcher.runOnce() called before start() — consumer state rows are not registered. Call start() first (production) or ensureRegistered() (tests after truncating kumiko_event_consumers).",
        );
      }
      return passes.runPass(true);
    },
  };
}

export type {
  ConsumerProgress,
  ConsumerRecoveryState,
  ConsumerTransitionRejection,
} from "./event-dispatcher-admin.ts";
export {
  ConsumerTransitionError,
  disableConsumer,
  enableConsumer,
  getAllConsumerProgress,
  getConsumerState,
  listConsumersWithState,
  restartConsumer,
  skipPoisonEvent,
} from "./event-dispatcher-admin.ts";
export { DEFAULT_BATCH_SIZE } from "./event-dispatcher-consumer-pass.ts";
export type * from "./event-dispatcher-types.ts";
