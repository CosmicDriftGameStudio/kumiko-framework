import { describe, expect, test } from "bun:test";
import type { DbConnection, DbTx } from "../../db/connection.ts";
import { fetchPendingEvents } from "../event-dispatcher-delivery.ts";
import { heldOpen, observer, pipelineStage } from "./pipeline-stage.ts";

const stage = pipelineStage();

const add = (name: string, db?: DbConnection | DbTx) =>
  stage.append("widget.created", { db, payload: { name } });

describe("EventConsumer.startFrom", () => {
  test("'now' seeds the cursor at the newest event and skips the history", async () => {
    const consumer = observer("test:consumer:now", { startFrom: "now" });
    await stage.appendWidgets("one", "two", "three");

    const dispatcher = await stage.dispatcherFor([consumer]);

    expect(await stage.stateOf(consumer)).toMatchObject({
      lastProcessedEventId: 3n,
      status: "idle",
    });
    const { byConsumer } = await dispatcher.runOnce();
    expect(byConsumer[consumer.name]).toEqual({ processed: 0, failed: 0 });
    expect(consumer.seen).toEqual([]);
    // Nothing was fetched and dropped either: from this cursor there is nothing pending.
    await stage.db.begin(async (tx: DbTx) => {
      expect(await fetchPendingEvents(tx, 3n, 100)).toEqual([]);
    });
  });

  test("by default a new consumer replays the whole history in order", async () => {
    const consumer = observer("test:consumer:beginning");
    await stage.appendWidgets("one", "two", "three", "four", "five");

    const dispatcher = await stage.dispatcherFor([consumer]);
    expect((await stage.stateOf(consumer))?.lastProcessedEventId).toBe(0n);

    const { byConsumer } = await dispatcher.runOnce();
    expect(byConsumer[consumer.name]).toEqual({ processed: 5, failed: 0 });
    expect(consumer.seen).toEqual(["one", "two", "three", "four", "five"]);
  });

  test("registering again after a redeploy keeps the advanced cursor", async () => {
    const consumer = observer("test:consumer:redeployed", { startFrom: "now" });
    const cursor = async () => (await stage.stateOf(consumer))?.lastProcessedEventId;
    await stage.appendWidget("before-mount");
    const dispatcher = await stage.dispatcherFor([consumer]);
    expect(await cursor()).toBe(1n);
    await stage.appendWidget("delivered");
    await dispatcher.runOnce();
    expect(await cursor()).toBe(2n);

    // The head moves on, so a second seeding at 'now' would be visible.
    await stage.appendWidget("missed-by-the-old-process");
    await stage.dispatcherFor([consumer]);

    expect(await cursor()).toBe(2n);
  });

  test("'now' next to an uncommitted lower id records a gap and delivers it later", async () => {
    const consumer = observer("test:consumer:now-out-of-order", { startFrom: "now" });
    const low = await heldOpen(stage.db, (tx) => add("low-id", tx));
    const high = await add("high-id");

    const dispatcher = await stage.dispatcherFor([consumer]);
    const pass = async () => (await dispatcher.runOnce()).byConsumer[consumer.name];
    try {
      expect((await stage.stateOf(consumer))?.lastProcessedEventId).toBe(BigInt(high.id));
      expect(await stage.pendingGapsOf(consumer)).not.toEqual([]);
      expect(await pass()).toEqual({ processed: 0, failed: 0 });
    } finally {
      await low.commit();
    }

    expect(await pass()).toEqual({ processed: 1, failed: 0 });
    expect(consumer.seen).toEqual(["low-id"]);
    expect(await stage.pendingGapsOf(consumer)).toEqual([]);
  });

  test("'now' takes over a consumer's gap and scans the ids above its cursor", async () => {
    const existing = observer("test:consumer:existing", { startFrom: "now" });
    const newcomer = observer("test:consumer:newcomer", { startFrom: "now" });
    const low = await heldOpen(stage.db, (tx) => add("low", tx));
    await add("anchor");
    await stage.dispatcherFor([existing]);
    expect(await stage.pendingGapsOf(existing)).toHaveLength(1);

    const above = await heldOpen(stage.db, (tx) => add("above", tx));
    await add("head");
    const dispatcher = await stage.dispatcherFor([newcomer]);
    try {
      expect(await stage.pendingGapsOf(newcomer)).toHaveLength(2);
    } finally {
      await Promise.all([low.commit(), above.commit()]);
    }

    await dispatcher.runOnce();
    expect([...newcomer.seen].sort()).toEqual(["above", "low"]);
    expect(await stage.pendingGapsOf(newcomer)).toEqual([]);
  });
});
