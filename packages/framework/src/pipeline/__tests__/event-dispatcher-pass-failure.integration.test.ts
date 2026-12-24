// Anything thrown inside a pass's transaction after the delivery rolls the consumer row back with
// it. The lag gauge is emitted last in that transaction, so a throwing gauge produces such a pass.
import { describe, expect, setSystemTime, test } from "bun:test";
import type { Meter } from "@cosmicdrift/kumiko-types/observability";
import type { DbTx } from "../../db/connection.ts";
import { recordConsumerPassFailure } from "../../db/queries/event-consumer.ts";
import { asRawClient } from "../../db/query.ts";
import { getFallbackMeter } from "../../observability/fallback.ts";
import { SHARED_INSTANCE_SENTINEL } from "../event-consumer-state.ts";
import type { EventConsumer } from "../event-dispatcher.ts";
import { observer, pipelineStage } from "./pipeline-stage.ts";

const stage = pipelineStage();
const INJECTED = "injected-lag-failure";

function meterFailingFor(fails: (consumer: string) => boolean): Meter {
  const base = getFallbackMeter();
  return {
    registerMetric: (definition) => base.registerMetric(definition),
    counter: (name) => base.counter(name),
    histogram: (name) => base.histogram(name),
    definitions: () => base.definitions(),
    gauge: (name) => {
      if (name !== "kumiko_event_consumer_lag_events") return base.gauge(name);
      return {
        set: (_value, labels) => {
          const consumer = String(labels?.["consumer"]);
          if (fails(consumer)) throw new Error(`${INJECTED}-for-${consumer}`);
        },
        inc: () => {},
        dec: () => {},
      };
    },
  };
}

const failingDispatcher = (failing: EventConsumer, others: readonly EventConsumer[] = []) =>
  stage.dispatcherFor([failing, ...others], {
    meter: meterFailingFor((name) => name === failing.name),
  });

describe("a pass that throws after the delivery", () => {
  test("is logged without a logger and changes last_error only", async () => {
    const flaky = observer("passfailure:flaky");
    const dispatcher = await failingDispatcher(flaky);
    await stage.appendWidget("one");
    expect(await stage.stateOf(flaky)).toMatchObject({ attempts: 0, lastError: null });

    const originalError = console.error;
    const logged: string[] = [];
    console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    try {
      await dispatcher.runOnce();
    } finally {
      console.error = originalError;
    }
    const ofConsumer = logged.filter((line) => line.includes(flaky.name));
    expect(ofConsumer.filter((line) => line.includes(INJECTED))).not.toEqual([]);
    // attempts is the dead-letter budget of handler throws, and this handler did not throw.
    expect(await stage.stateOf(flaky)).toMatchObject({
      attempts: 0,
      lastError: expect.stringContaining(INJECTED),
      lastProcessedEventId: 0n,
    });
  });

  test("backs the consumer off instead of retrying every tick, others go on", async () => {
    const flaky = observer("passfailure:backoff");
    const healthy = observer("passfailure:healthy");
    const dispatcher = await failingDispatcher(flaky, [healthy]);
    await stage.appendWidget("first");
    await dispatcher.runOnce();
    expect(await stage.stateOf(flaky)).toMatchObject({ attempts: 0, lastProcessedEventId: 0n });

    await stage.appendWidget("second");
    // Cleared so that a skipped tick is visible: another run would write the error back.
    await stage.setState(flaky, { lastError: null });
    const { byConsumer } = await dispatcher.runOnce();

    expect(await stage.stateOf(flaky)).toMatchObject({ attempts: 0, lastError: null });
    expect(healthy.seen).toEqual(["first", "second"]);
    expect(byConsumer[healthy.name]?.processed).toBeGreaterThan(0);
  });

  test("a successful pass clears the backoff, so the next failure is not skipped", async () => {
    const consumer = observer("passfailure:recovers");
    let failing = true;
    const dispatcher = await stage.dispatcherFor([consumer], {
      meter: meterFailingFor(() => failing),
    });
    await stage.appendWidget("one");
    await dispatcher.runOnce();
    expect(await stage.stateOf(consumer)).toMatchObject({ attempts: 0, lastProcessedEventId: 0n });

    failing = false;
    setSystemTime(new Date(Date.now() + 1100));
    try {
      await dispatcher.runOnce();
    } finally {
      setSystemTime();
    }
    expect(await stage.stateOf(consumer)).toMatchObject({
      status: "idle",
      attempts: 0,
      lastError: null,
      lastProcessedEventId: 1n,
    });

    failing = true;
    await stage.appendWidget("two");
    await dispatcher.runOnce();
    expect(await stage.stateOf(consumer)).toMatchObject({
      attempts: 0,
      lastError: expect.stringContaining(INJECTED),
      lastProcessedEventId: 1n,
    });
  });

  test("never spends the dead-letter budget, however often it repeats", async () => {
    const flaky = observer("passfailure:budget");
    await failingDispatcher(flaky);
    await stage.setState(flaky, { attempts: 9 });
    await stage.appendWidget("one");

    // A dispatcher of its own per pass: the backoff lives in memory and would skip the next one.
    for (let failure = 0; failure < 3; failure++) {
      await (await failingDispatcher(flaky)).runOnce();
    }

    const state = await stage.stateOf(flaky);
    expect(state?.attempts).toBe(9);
    expect(state?.status).not.toBe("dead");
  });
});

describe("recordConsumerPassFailure next to a concurrent replica", () => {
  const consumer = observer("passfailure:record-guard");
  const record = (error: string) =>
    recordConsumerPassFailure(stage.db, consumer.name, SHARED_INSTANCE_SENTINEL, error, 5n);
  const lastError = async () => (await stage.stateOf(consumer))?.lastError;

  test.each([
    ["is written while the cursor is where the failed pass started", 5n, "boom"],
    ["is dropped once another replica moved the cursor", 9n, null],
  ])("the error %s", async (_case, cursor, stored) => {
    await stage.dispatcherFor([consumer]);
    await stage.setState(consumer, { lastProcessedEventId: cursor });
    await record("boom");
    expect(await lastError()).toBe(stored);
  });

  test("a row locked by another pass is skipped instead of waited for", async () => {
    await stage.dispatcherFor([consumer]);
    await stage.setState(consumer, { lastProcessedEventId: 5n });
    await stage.db.begin(async (tx: DbTx) => {
      await asRawClient(tx).unsafe(
        `SELECT 1 FROM kumiko_event_consumers WHERE name = $1 FOR UPDATE`,
        [consumer.name],
      );
      await record("blocked?");
    });
    expect(await lastError()).toBeNull();
  });
});
