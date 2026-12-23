import type { IrreversibleWithoutEntryHandler } from "@cosmicdrift/kumiko-types/config";
import type { Meter, Tracer } from "@cosmicdrift/kumiko-types/observability";
import type { DbConnection, DbTx, PgListenClient } from "../db/connection.ts";
import type { AppContext } from "../engine/types/index.ts";
import type { StoredEvent } from "../event-store/index.ts";

// The dispatcher's consumer turn; present on every delivery through the dispatcher. Writes on `tx`
// commit atomically with the consumer cursor.
export type ConsumerTurn = { readonly tx: DbTx };

export type EventConsumerHandler = (
  event: StoredEvent,
  ctx: AppContext,
  turn?: ConsumerTurn,
) => Promise<void>;

// Batch variant of EventConsumerHandler — receives all events of one
// delivery turn in id order, meant for side-effect sinks (search index,
// bulk fan-out) that can collapse a turn into one round-trip. `handler`
// stays mandatory and is the fallback: if the batch throws, the dispatcher
// re-delivers the same events one by one through `handler`, so errorPolicy
// (maxAttempts, skipApplyErrors, dead-lettering) applies per event exactly
// as before. The batch handler must therefore be replay-safe — a partially
// applied batch gets re-applied event by event under the same idempotency
// rule as `handler`. Events appended from inside a batch handler carry the
// LAST event's causation id only.
export type EventConsumerBatchHandler = (
  events: readonly StoredEvent[],
  ctx: AppContext,
  turn: BatchTurnControl,
) => Promise<void>;

// Lets a batch handler hold back the events of one failing partition (a tenant whose search
// index rejects writes) while the rest of the turn goes through. Held events are kept in
// pending_gaps, so they survive restarts and come back first, in id order, on every later turn
// until the handler stops holding them. The consumer stays idle with lastError set; holding
// never counts towards maxAttempts, like errorPolicy.isTransientError, because dead-lettering
// the shared consumer would stall every other partition. Escalating is the handler's job,
// up to EventDispatcherOptions.maxPendingGapRanges: past it the consumer escalates like a
// poison event so the cursor row stays bounded.
export type BatchTurnControl = {
  // stillBackingOff marks a hold that waits out an earlier failure without calling the failing
  // dependency again; such a pass does not count towards the pending-gap-limit escalation.
  readonly holdForRetry: (
    eventIds: readonly string[],
    reason: string,
    options?: { readonly stillBackingOff?: boolean },
  ) => void;
};

// Per-consumer error policy. When skipApplyErrors is true and handler throws,
// the dispatcher logs the error, advances the cursor past the offending event,
// and keeps delivering — instead of the default retry + dead-letter flow.
// Wire by copying MultiStreamProjectionDefinition.errorMode.continuous into
// the EventConsumer (see api/server.ts MSP wiring).
export type EventConsumerErrorPolicy = {
  readonly skipApplyErrors?: boolean;
  // Per-consumer override of EventDispatcherOptions.maxAttempts. A consumer
  // that depends on infra which may still be provisioning at boot (search
  // adapter, external APIs) needs more retry headroom than the dispatcher-
  // wide default before it gets dead-lettered.
  readonly maxAttempts?: number;
  // A failure this predicate accepts (infra outage, not a poison event) is retried without
  // counting towards maxAttempts, so it never dead-letters the consumer.
  readonly isTransientError?: (error: unknown) => boolean;
};

export type EventConsumer = {
  readonly name: string;
  readonly handler: EventConsumerHandler;
  // Optional batch fast-path for this turn's events — see
  // EventConsumerBatchHandler for the fallback and replay-safety contract.
  readonly batchHandler?: EventConsumerBatchHandler;
  // Runs after a turn that processed events has committed (cursor and handler writes are durable),
  // so a signal sent from here is never ahead of the data it announces. A throw is logged and
  // changes nothing: the pass counts as successful, the cursor stays and no backoff starts.
  readonly afterTurnCommit?: () => Promise<void>;
  readonly errorPolicy?: EventConsumerErrorPolicy;
  // Owning feature — when present, the dispatcher skips this consumer's
  // pass while the feature is globally disabled. Events remain in the store
  // and the consumer resumes from the same cursor when the feature is
  // re-enabled (no data loss, no replay). System consumers (SSE, search,
  // framework-level plumbing) omit this and always run.
  readonly featureName?: string;
  // Delivery semantics across multi-instance deploys:
  //   "shared"       (default) — one cursor across all instances. SKIP LOCKED
  //                   serialises; each event delivered exactly once globally.
  //   "per-instance" — one cursor per (name, dispatcher.instanceId) shard.
  //                   Every process delivers every event independently. For
  //                   push-to-local-subscribers (SSE broker, in-memory cache
  //                   invalidators). Handler MUST be side-effect-free with
  //                   respect to shared storage (no DB writes), otherwise
  //                   each instance duplicates the effect.
  readonly delivery?: "shared" | "per-instance";
  // Where the consumer's cursor starts on its FIRST registration. Default
  // "beginning" replays the full log. "now" seeds the cursor at the current
  // MAX(events.id) so mounting the consumer into an existing app does not
  // retroactively fire side effects for historical events. Only affects the
  // first registration — an existing cursor row is never clobbered.
  readonly startFrom?: "beginning" | "now";
  // Carried into the delivery scope so the irreversible-operation gate lets this consumer's
  // direct primitive calls pass; every other consumer is refused.
  readonly irreversibleWithoutEntryHandler?: IrreversibleWithoutEntryHandler;
};

// Result of a dispatcher pass (runOnce / doPass). Shared across the public
// interface and the internal helpers so all three sites agree on the shape
// — adding a counter in one place wouldn't have compiled on the others
// when the type was inlined in each signature.
export type DispatcherPassResult = {
  readonly processed: number;
  readonly failed: number;
  readonly byConsumer: Record<string, { processed: number; failed: number }>;
};

export type EventDispatcher = {
  start(): Promise<void>;
  stop(): Promise<void>;
  // Force one pass now (tests drain deterministically via this).
  // Throws if start() was never called — pre-registration of consumer
  // state rows is a precondition, not a side-effect of the pass itself.
  runOnce(): Promise<DispatcherPassResult>;
  // Idempotent re-pre-registration of consumer state rows. Exists as a
  // test-teardown surface: after `TRUNCATE kumiko_event_consumers` the
  // rows are gone, and strict acquire() would skip every consumer as
  // "not_registered". Tests call ensureRegistered() to repopulate without
  // a full stop/start cycle. Production never needs this — start() runs
  // it once on boot and the rows survive dispatcher lifetime.
  ensureRegistered(): Promise<void>;
  // Waits out a pass already in flight, without touching the timer or the
  // LISTEN subscription — unlike stop(), the dispatcher keeps running
  // afterwards. Test-teardown surface: a beforeEach/afterEach that resets
  // the events table (TRUNCATE) must not race a pass this same dispatcher
  // started (timer tick or NOTIFY wake-up) that is still writing into the
  // tables the reset is about to wipe. No-op when nothing is in flight.
  drain(): Promise<void>;
  // Runs `fn` with the timer and LISTEN wake-ups suppressed, after waiting out
  // passes already in flight. drain() alone only narrows the window: a tick or
  // NOTIFY landing right after it starts a new pass that races a TRUNCATE.
  // Explicit runOnce() calls are not suppressed. Test-reset surface.
  withBackgroundPassesPaused<T>(fn: () => Promise<T>): Promise<T>;
  // Read-only view of the consumers this dispatcher is wired with. Exists
  // for lane-filter assertions in split-deploy tests and for
  // the boot-validator coverage check: every registered MSP
  // must appear in at least one process's dispatcher). No runtime semantics
  // — the list doesn't change after construction.
  readonly consumers: readonly EventConsumer[];
};

export type EventDispatcherOptions = {
  readonly db: DbConnection;
  readonly consumers: readonly EventConsumer[];
  readonly context: AppContext;
  readonly batchSize?: number;
  // Default 100 ms, or 1000 ms when pgClient is wired (poll is then only a safety net).
  readonly pollIntervalMs?: number;
  readonly maxAttempts?: number;
  // Bounded auto-revival of a "dead" consumer. A dead consumer whose last
  // write is older than rearmCooldownMs gets reset to idle and retried.
  // rearmCount tracks re-arms since the last delivery that actually
  // advanced the cursor — a poison event never advances it, so it climbs
  // 1→maxRearmCount and then stays dead permanently; a transient failure
  // that later delivers successfully resets it back to 0, so an unrelated
  // future outage gets its own fresh budget. restartConsumer()/
  // enableConsumer()/skipPoisonEvent() also reset it (an operator vouching
  // the consumer is healthy again).
  readonly rearmCooldownMs?: number;
  readonly maxRearmCount?: number;
  // Upper bound on a batch consumer's pending gap ranges (held events of a failing tenant).
  // At the bound it takes no new events and escalates like a poison event; see
  // isIntakePausedByPendingGapLimit.
  readonly maxPendingGapRanges?: number;
  readonly tracer?: Tracer;
  readonly meter?: Meter;
  // Identifies THIS dispatcher process in the consumer-state table. Used as
  // the `instance_id` value for every per-instance consumer's cursor row.
  // Shared-delivery consumers ignore this and always use
  // SHARED_INSTANCE_SENTINEL. Default undefined — dispatchers without any
  // per-instance consumers don't need it. Required when at least one
  // consumer has delivery="per-instance"; createEventDispatcher throws on
  // boot if the invariant is violated, avoiding a later runtime surprise.
  readonly instanceId?: string;
  // Optional LISTEN-capable client (Bun.SQL) for wake-up
  // (Sprint E.4). When present, `.start()` subscribes to EVENTS_PUBSUB_CHANNEL
  // and fires runOnce on each NOTIFY — delivery latency becomes TCP-round-
  // trip instead of the poll interval. The polling timer remains active as a
  // safety net (missed NOTIFYs from crashes, subscription drops); buildServer
  // wires context.db here by default when it can LISTEN.
  readonly pgClient?: PgListenClient;
};
