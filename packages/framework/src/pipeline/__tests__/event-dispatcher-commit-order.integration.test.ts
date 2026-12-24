// Event ids are handed out at INSERT, before the commit: a writer with a lower id can commit after
// one with a higher id. The dispatcher keeps such invisible ids below its cursor as pending gaps
// until they show up or are proven rolled back.
import { expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import type { DbConnection, DbTx } from "../../db/connection.ts";
import { asRawClient } from "../../db/query.ts";
import { generateId } from "../../utils/index.ts";
import type { EventDispatcher } from "../event-dispatcher.ts";
import { skipPoisonEvent } from "../event-dispatcher-admin.ts";
import { heldOpen, type Observer, observer, passes, pipelineStage } from "./pipeline-stage.ts";

const stage = pipelineStage({ dbPoolMax: 10 });

const add = (name: string, db?: DbConnection | DbTx) =>
  stage.append("widget.created", { db, payload: { name } });

// xmin is cluster-wide: a parallel test's open transaction can hold it back briefly.
const gapsClose = (dispatcher: EventDispatcher, consumer: Observer) =>
  waitFor(
    async () => {
      await dispatcher.runOnce();
      expect(await stage.pendingGapsOf(consumer)).toEqual([]);
    },
    { delays: [20, 100, 500, 1000, 3000] },
  );

test("an event whose transaction commits late is still delivered", async () => {
  const consumer = observer("commitorder:late");
  const dispatcher = await stage.dispatcherFor([consumer]);
  await using low = await heldOpen(stage.db, (tx) => add("A", tx));
  await stage.appendWidget("B");
  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(consumer.seen).toEqual(["B"]);

  await low.commit();

  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(consumer.seen).toEqual(["B", "A"]);
  expect(await stage.pendingGapsOf(consumer)).toEqual([]);
});

test("a rolled-back lower id is proven burnt and holds nothing back", async () => {
  const consumer = observer("commitorder:burnt");
  const dispatcher = await stage.dispatcherFor([consumer]);
  const rolledBack = new Error("rolled back on purpose");
  const write = stage.db.begin(async (tx: DbTx) => {
    await add("burnt", tx);
    throw rolledBack;
  });
  await expect(write).rejects.toBe(rolledBack);
  await stage.appendWidget("real");

  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(consumer.seen).toEqual(["real"]);
  expect(await stage.pendingGapsOf(consumer)).not.toEqual([]);

  await gapsClose(dispatcher, consumer);
  expect(consumer.seen).toEqual(["real"]);
});

test("a huge id jump, as after a prune, is a few ranges, not one gap per id", async () => {
  const consumer = observer("commitorder:huge-gap");
  const dispatcher = await stage.dispatcherFor([consumer]);
  await asRawClient(stage.db).unsafe(
    `SELECT setval(pg_get_serial_sequence('kumiko_events', 'id'), 100000)`,
  );
  await stage.appendWidget("faraway");

  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(consumer.seen).toEqual(["faraway"]);
  expect((await stage.pendingGapsOf(consumer)).length).toBeLessThan(10);

  await stage.appendWidget("after-jump");
  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(consumer.seen).toEqual(["faraway", "after-jump"]);

  await gapsClose(dispatcher, consumer);
});

test("skipPoisonEvent skips the failed event, not a late writer in a pending gap", async () => {
  const consumer = observer("commitorder:skip-poison");
  consumer.poison.add("P");
  const dispatcher = await stage.dispatcherFor([consumer], { maxAttempts: 1 });
  await using low = await heldOpen(stage.db, (tx) => add("A", tx));
  await stage.appendWidget("B");
  expect((await dispatcher.runOnce()).processed).toBe(1);
  expect(await stage.pendingGapsOf(consumer)).not.toEqual([]);

  const poison = await add("P");
  await dispatcher.runOnce();
  await low.commit();

  const { skippedEventId } = await skipPoisonEvent(stage.db, consumer.name);
  expect(skippedEventId).toBe(BigInt(poison.id));

  await dispatcher.runOnce();
  expect(consumer.seen).toEqual(["B", "A"]);
});

test("parallel appends on the pool are all delivered and leave no gap", async () => {
  const consumer = observer("commitorder:parallel");
  const dispatcher = await stage.dispatcherFor([consumer]);
  const aggregateIds = Array.from({ length: 20 }, () => generateId());
  await Promise.all(
    aggregateIds.map((aggregateId) => stage.append("widget.created", { aggregateId })),
  );

  await passes(dispatcher, 2);

  const delivered = new Set(consumer.events.map(({ aggregateId }) => aggregateId));
  expect([...delivered].sort()).toEqual(aggregateIds.sort());
  expect(await stage.pendingGapsOf(consumer)).toEqual([]);
});
