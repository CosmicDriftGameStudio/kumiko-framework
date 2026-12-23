import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import { emitEventConsumerPassSkipped } from "../observability/standard-metrics.ts";
import type { createDatabaseSignals } from "./event-dispatcher-connection.ts";
import {
  type ConsumerPassDeps,
  type ConsumerTurnResult,
  type PassHead,
  processConsumer,
} from "./event-dispatcher-consumer-pass.ts";
import { consumerInstanceId } from "./event-dispatcher-delivery.ts";
import type { DispatcherPassResult, EventConsumer } from "./event-dispatcher-types.ts";

// Each turn's db.begin() takes a pool connection, plus any the handler takes via context.db. The
// app pool defaults to max=10 and is shared with HTTP handlers; a pool no larger than this limit
// can deadlock, with every connection held by a turn TX whose handler waits for one more.
const MAX_CONCURRENT_CONSUMER_TURNS = 4;

async function settleAll(promises: Iterable<Promise<unknown>>): Promise<void> {
  await Promise.all(
    [...promises].map((promise) =>
      promise.catch(() => {
        // skip: errors already recorded per-consumer inside the pass
      }),
    ),
  );
}

function createTurnSlots(limit: number): () => Promise<() => void> {
  let active = 0;
  const waiters: Array<() => void> = [];
  return async () => {
    if (active >= limit) {
      // The releasing turn hands its slot over directly (count unchanged),
      // so a synchronous acquire in between cannot overshoot the limit.
      await new Promise<void>((resolve) => waiters.push(resolve));
    } else {
      active++;
    }
    let released = false;
    return () => {
      // skip: already released — calling this twice must not free the same slot twice
      if (released) return;
      released = true;
      const nextWaiter = waiters.shift();
      if (nextWaiter) nextWaiter();
      else active--;
    };
  };
}

type PassSnapshot = {
  readonly effective: ReadonlySet<string> | undefined;
  readonly idleKeys: ReadonlySet<string>;
  readonly passHead: PassHead;
  readonly isWakeUpPass: boolean;
};

function createConsumerTurns(deps: ConsumerPassDeps, onFollowUp: () => void) {
  const { options, meter, consumerBackoff } = deps;
  const acquireTurnSlot = createTurnSlots(MAX_CONCURRENT_CONSUMER_TURNS);
  // Per (consumer, instanceId), so one slow consumer never holds back the others.
  const inFlightTurns = new Map<string, Promise<ConsumerTurnResult>>();
  // Keys whose wake-up arrived while their turn was running; the turn's end schedules a pass.
  const followUpRequestedKeys = new Set<string>();

  // Decided synchronously, before a promise is registered: a gated consumer that occupied
  // inFlightTurns would look "still running" forever.
  function isGated(consumer: EventConsumer, key: string, pass: PassSnapshot): boolean {
    const { effective } = pass;
    if (effective && consumer.featureName && !effective.has(consumer.featureName)) return true;
    const backoff = consumerBackoff.get(key);
    if (backoff && backoff.retryAtMs > Date.now()) return true;
    if (!pass.idleKeys.has(key)) return false;
    // Provably nothing to deliver, so it is not presently failing either. No transaction or span
    // is opened, which is why the skip is counted instead.
    consumerBackoff.delete(key);
    emitEventConsumerPassSkipped(
      meter,
      { consumer: consumer.name, instanceId: consumerInstanceId(consumer, options.instanceId) },
      "idle",
    );
    return true;
  }

  async function run(consumer: EventConsumer, pass: PassSnapshot): Promise<ConsumerTurnResult> {
    const key = `${consumer.name}:${consumerInstanceId(consumer, options.instanceId)}`;
    const existing = inFlightTurns.get(key);
    if (existing !== undefined) {
      // Follow-up passes must not request follow-ups themselves, or two non-idle consumers
      // (pending gaps, dead) with overlapping turns keep re-triggering each other in a hot loop.
      if (pass.isWakeUpPass) followUpRequestedKeys.add(key);
      return existing;
    }
    if (isGated(consumer, key, pass)) return { processed: 0, failed: 0 };

    // Registered before awaiting the slot — a turn queued behind the
    // concurrency limit still counts as in-flight, so it isn't started twice.
    const turn = (async () => {
      const releaseSlot = await acquireTurnSlot();
      try {
        return await processConsumer(deps, consumer, pass.passHead);
      } finally {
        releaseSlot();
      }
    })();
    inFlightTurns.set(key, turn);
    let deliveredEvents = false;
    try {
      const result = await turn;
      deliveredEvents = result.processed > 0;
      return result;
    } finally {
      if (inFlightTurns.get(key) === turn) inFlightTurns.delete(key);
      // A NOTIFY during the turn was coalesced into it.
      const wakeUpAbsorbed = followUpRequestedKeys.delete(key);
      if (wakeUpAbsorbed || deliveredEvents) onFollowUp();
    }
  }

  return { run, drain: () => settleAll(inFlightTurns.values()) };
}

// One pass runs a turn for every consumer. Tracks passes and turns so stop() and drain() can wait.
export function createDispatcherPasses(input: {
  readonly deps: ConsumerPassDeps;
  readonly signals: ReturnType<typeof createDatabaseSignals>;
  readonly isRunning: () => boolean;
}) {
  const { deps, signals, isRunning } = input;
  const { consumers, context } = deps.options;
  // processConsumer handles one batch per turn; a follow-up pass avoids waiting for the poll.
  const turns = createConsumerTurns(deps, () => {
    if (isRunning()) startBackgroundPass(false);
  });
  // A pass still in the idle pre-check has no turn in flight yet; stop() must wait for it too, or
  // it keeps querying the pool that is about to close.
  const inFlightPasses = new Set<Promise<DispatcherPassResult>>();
  let backgroundPassPauseDepth = 0;

  async function drain(): Promise<void> {
    await settleAll(inFlightPasses);
    await turns.drain();
  }

  // Timer and LISTEN callback; the LISTEN driver passes the payload, so this takes no arguments.
  function runBackgroundPass(): void {
    startBackgroundPass(true);
  }

  function startBackgroundPass(isWakeUpPass: boolean): void {
    // skip: background passes are paused
    if (backgroundPassPauseDepth > 0) return;
    void runPass(isWakeUpPass).catch(() => {
      // skip: per-consumer errors already recorded in the state row
    });
  }

  async function runPass(isWakeUpPass: boolean): Promise<DispatcherPassResult> {
    // Per pass, never around start(): the poll loop itself must stay outside any scope.
    const pass = runInSystemRowLevelSecurityScope(
      "event dispatcher pass runs consumers for every tenant",
      () => doPass(isWakeUpPass),
    );
    inFlightPasses.add(pass);
    try {
      return await pass;
    } finally {
      inFlightPasses.delete(pass);
    }
  }

  async function doPass(isWakeUpPass: boolean): Promise<DispatcherPassResult> {
    // One feature-toggle snapshot per pass, so all consumers see the same disabled set. Resolved
    // for SYSTEM_TENANT_ID: async replay is tier-agnostic, tier cuts apply at request time.
    const effective = context.effectiveFeatures?.(SYSTEM_TENANT_ID);
    const idleKeys = await signals.selectIdleKeys();
    const pass = { effective, idleKeys, passHead: { value: undefined }, isWakeUpPass };

    // Every consumer runs its own turn concurrently, so a slow one does not block the others.
    const results = await Promise.all(
      consumers.map(async (consumer) => {
        const result = await turns.run(consumer, pass);
        return [consumer.name, result] as const;
      }),
    );
    return {
      processed: results.reduce((sum, [, result]) => sum + result.processed, 0),
      failed: results.reduce((sum, [, result]) => sum + result.failed, 0),
      byConsumer: Object.fromEntries(results),
    };
  }

  async function withBackgroundPassesPaused<T>(fn: () => Promise<T>): Promise<T> {
    backgroundPassPauseDepth++;
    try {
      await drain();
      return await fn();
    } finally {
      backgroundPassPauseDepth--;
      // A NOTIFY that arrived during the pause was dropped by runBackgroundPass.
      if (backgroundPassPauseDepth === 0 && isRunning()) runBackgroundPass();
    }
  }

  return { runPass, runBackgroundPass, drain, withBackgroundPassesPaused };
}
