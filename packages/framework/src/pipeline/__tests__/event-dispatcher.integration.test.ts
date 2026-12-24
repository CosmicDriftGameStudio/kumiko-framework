import { describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbConnection } from "../../db/connection.ts";
import { asRawClient, selectMany } from "../../db/query.ts";
import type { Logger } from "../../logging/types.ts";
import { eventConsumerStateTable, SHARED_INSTANCE_SENTINEL } from "../event-consumer-state.ts";
import { getAllConsumerProgress } from "../event-dispatcher-admin.ts";
import {
  observer,
  passes,
  pipelineStage,
  projectionObserver,
  whileRunning,
} from "./pipeline-stage.ts";

const a = projectionObserver("observer-a");
const b = projectionObserver("observer-b");
const stage = pipelineStage({ observers: [a, b] });

describe("delivery", () => {
  test("every consumer gets every event in id order and advances its own cursor", async () => {
    await stage.appendWidgets("one", "two", "three");
    expect(a.events).toEqual([]);
    expect(await stage.stateOf(a)).toMatchObject({ lastProcessedEventId: 0n, status: "idle" });

    const { byConsumer } = await stage.dispatcher.runOnce();

    for (const consumer of [a, b]) {
      expect(byConsumer[consumer.name]).toEqual({ processed: 3, failed: 0 });
      expect(consumer.seen).toEqual(["one", "two", "three"]);
      expect(consumer.events.map(({ type }) => type)).toEqual(Array(3).fill("widget.created"));
      expect(await stage.stateOf(consumer)).toMatchObject({
        status: "idle",
        lastProcessedEventId: 3n,
      });
    }
  });

  test("an idle pass writes nothing, the next event comes without a replay", async () => {
    await stage.appendWidget("one");
    const first = await stage.dispatcher.runOnce();
    expect(first.byConsumer[a.name]?.processed).toBe(1);
    const before = await stage.stateOf(a);

    const idle = await stage.dispatcher.runOnce();

    expect(idle.byConsumer[a.name]).toEqual({ processed: 0, failed: 0 });
    expect(a.seen).toEqual(["one"]);
    const after = await stage.stateOf(a);
    // Otherwise every empty poll tick burns a WAL record.
    expect(after?.updatedAt.epochMilliseconds).toBe(before?.updatedAt.epochMilliseconds);
    expect(after?.status).toBe(before?.status);

    await stage.appendWidgets("two", "three");
    const second = await stage.dispatcher.runOnce();
    expect(second.byConsumer[a.name]).toEqual({ processed: 2, failed: 0 });
  });

  test("a throwing consumer halts its own cursor only", async () => {
    await stage.appendWidgets("safe-1", "poison", "safe-3");
    b.poison.add("poison");
    const rows = await selectMany(stage.db, eventConsumerStateTable, { name: a.name });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ lastProcessedEventId: 0n });

    await stage.dispatcher.runOnce();

    expect(a.events).toHaveLength(3);
    expect(b.seen).toEqual(["safe-1"]);
    expect(await stage.stateOf(a)).toMatchObject({ status: "idle", lastProcessedEventId: 3n });
    expect(await stage.stateOf(b)).toMatchObject({
      status: "idle",
      lastProcessedEventId: 1n,
      attempts: 1,
      lastError: expect.stringContaining("event 2 poisoned"),
    });
  });

  test("the tenth failure marks the consumer dead for good, the others go on", async () => {
    await stage.appendWidget("poison");
    b.poison.add("poison");

    await passes(stage.dispatcher, 10);

    expect(await stage.stateOf(b)).toMatchObject({
      status: "dead",
      attempts: 10,
      lastError: expect.stringContaining("event 1 poisoned"),
    });
    expect(a.events).toHaveLength(1);
    expect(await stage.stateOf(a)).toMatchObject({ status: "idle", lastProcessedEventId: 1n });

    await stage.appendWidget("after-death");
    await stage.dispatcher.runOnce();

    expect(a.events).toHaveLength(2);
    expect(await stage.stateOf(b)).toMatchObject({ status: "dead", attempts: 10 });
  });

  test("getAllConsumerProgress reports the distance to the newest event", async () => {
    const progress = async () => {
      const shards = await getAllConsumerProgress(stage.db, [a.name, b.name]);
      return Object.fromEntries(shards.map((shard) => [shard.name, shard]));
    };
    await stage.appendWidgets("one", "two");
    await stage.dispatcher.runOnce();
    const caughtUp = { highWaterMark: 2n, lastProcessedEventId: 2n, lag: 0n };
    expect(await progress()).toMatchObject({ [a.name]: caughtUp, [b.name]: caughtUp });

    await stage.appendWidgets("three", "four", "five");
    const behind = { highWaterMark: 5n, lastProcessedEventId: 2n, lag: 3n };
    expect(await progress()).toMatchObject({ [a.name]: behind, [b.name]: behind });
  });
});

// Fails only the idle pre-check, the one query zipping name and instance arrays via unnest.
function dbWithFailingPreCheck(db: DbConnection, shouldFail: () => boolean): DbConnection {
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop !== "unsafe") return value.bind(target);
      return (sql: string, params?: readonly unknown[]) =>
        shouldFail() && sql.includes("unnest")
          ? Promise.reject(new Error("simulated idle pre-check blip"))
          : value.call(target, sql, params);
    },
  });
}

describe("idle consumers", () => {
  test("an idle pass takes no row lock, a later event is still delivered", async () => {
    // Locking the row FOR UPDATE would set its xmax and force a commit fsync on every poll tick.
    const xmax = async (): Promise<string | undefined> => {
      const [row] = await asRawClient(stage.db).unsafe<{ xmax: string }>(
        `SELECT xmax::text FROM kumiko_event_consumers WHERE name = $1 AND instance_id = $2`,
        [a.name, SHARED_INSTANCE_SENTINEL],
      );
      return row?.xmax;
    };
    await stage.appendWidget("drain-me");
    await stage.dispatcher.runOnce();
    const before = await xmax();
    expect(before).toBeDefined();

    await stage.dispatcher.runOnce();
    expect(await xmax()).toBe(before);

    await stage.appendWidget("wake-me");
    expect((await stage.dispatcher.runOnce()).processed).toBeGreaterThan(0);
    expect(a.seen).toEqual(["drain-me", "wake-me"]);
  });

  test("an idle pass counts one skipped turn, a pass with work counts none", async () => {
    const consumer = observer("stage:skip-counter");
    const dispatcher = await stage.dispatcherFor([consumer]);
    const skipped = () => stage.metric("kumiko_event_consumer_pass_skipped_total");

    await dispatcher.runOnce();
    expect(skipped()).toHaveLength(1);
    expect(skipped()[0]).toMatchObject({
      type: "counter.inc",
      labels: { consumer: consumer.name, reason: "idle" },
    });

    await stage.appendWidget("wake");
    await dispatcher.runOnce();
    expect(skipped()).toHaveLength(1);
  });

  test("a failing pre-check still delivers and is logged once per outage", async () => {
    let failing = true;
    const errors: string[] = [];
    const log: Logger = {
      info: () => {},
      warn: () => {},
      error: (message) => errors.push(message),
      debug: () => {},
      child: () => log,
    };
    const outages = () => errors.filter((line) => line.includes("idle pre-check failed")).length;
    const consumer = observer("stage:pre-check-fallback");
    const dispatcher = await stage.dispatcherFor([consumer], {
      db: dbWithFailingPreCheck(stage.db, () => failing),
      context: { db: stage.db, log },
    });

    await stage.appendWidget("during-blip");
    await dispatcher.runOnce();
    expect(consumer.seen).toEqual(["during-blip"]);
    expect(outages()).toBe(1);

    await passes(dispatcher, 2);
    expect(outages()).toBe(1);

    failing = false;
    await dispatcher.runOnce();
    failing = true;
    await dispatcher.runOnce();
    expect(outages()).toBe(2);
  });
});

describe("turns per consumer", () => {
  test("a blocked consumer does not hold back the next one", async () => {
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    // The blocking one comes first: a serial pass over the consumers would block the fast one too.
    const blocking = observer("stage:blocking");
    blocking.before = () => {
      entered.resolve();
      return gate.promise;
    };
    const fast = observer("stage:fast");
    const delivered = (consumer: typeof fast) =>
      waitFor(async () => (await stage.stateOf(consumer))?.lastProcessedEventId === 1n, {
        delays: [20, 50, 100, 250, 500],
      });

    await whileRunning(
      await stage.dispatcherFor([blocking, fast], { pollIntervalMs: 30 }),
      async () => {
        try {
          await stage.appendWidget("one");
          await entered.promise;
          await delivered(fast);
          expect(fast.seen).toEqual(["one"]);
          expect((await stage.stateOf(blocking))?.lastProcessedEventId).toBe(0n);

          gate.resolve();
          await delivered(blocking);
        } finally {
          // stop() drains the turns in flight and would hang on a handler that never settles.
          gate.resolve();
        }
      },
    );
  });

  test("the lag gauges of one pass all measure against the head of that pass", async () => {
    const consumers = [observer("stage:lag-a"), observer("stage:lag-b")];
    const dispatcher = await stage.dispatcherFor(consumers, { batchSize: 1 });
    const lag = () => stage.lastPerConsumer("kumiko_event_consumer_lag_events");
    await stage.appendWidgets("one", "two", "three");

    await dispatcher.runOnce();
    expect(lag()).toEqual({ "stage:lag-a": 2, "stage:lag-b": 2 });

    await passes(dispatcher, 2);
    expect(lag()).toEqual({ "stage:lag-a": 0, "stage:lag-b": 0 });
  });
});
