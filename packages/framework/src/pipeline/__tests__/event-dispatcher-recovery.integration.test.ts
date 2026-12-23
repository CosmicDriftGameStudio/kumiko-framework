import { describe, expect, test } from "bun:test";
import { withoutAmbientTemporal } from "@cosmicdrift/kumiko-testing/helpers";
import {
  disableConsumer,
  enableConsumer,
  restartConsumer,
  skipPoisonEvent,
} from "../event-dispatcher-admin.ts";
import { passes, pipelineStage, projectionObserver } from "./pipeline-stage.ts";

const consumer = projectionObserver("observer");
const stage = pipelineStage({ observers: [consumer] });

const state = () => stage.stateOf(consumer);
const pass = () => stage.dispatcher.runOnce();
const exhaustAttempts = () => passes(stage.dispatcher, 10);
// Lets the re-arm cooldown of 5 minutes elapse without waiting for it.
const cooldownElapses = () =>
  stage.setState(consumer, { updatedAt: Temporal.Now.instant().subtract({ minutes: 10 }) });

async function dieOn(name: string): Promise<void> {
  consumer.poison.add(name);
  await stage.appendWidget(name);
  await exhaustAttempts();
}

describe("restartConsumer", () => {
  test("sets a dead consumer idle at its cursor; the next pass retries", async () => {
    await dieOn("poison");
    const dead = await state();
    expect(dead).toMatchObject({ status: "dead", attempts: 10 });

    expect(await restartConsumer(stage.db, consumer.name)).toMatchObject({
      status: "idle",
      attempts: 0,
      lastError: null,
      lastProcessedEventId: dead?.lastProcessedEventId,
    });

    await pass();
    expect(await state()).toMatchObject({
      attempts: 1,
      lastError: expect.stringContaining("poisoned: poison"),
    });
  });

  test("a healthy consumer can be neither restarted nor enabled", async () => {
    await stage.appendWidget("clean");
    await pass();
    expect((await state())?.status).toBe("idle");
    await expect(restartConsumer(stage.db, consumer.name)).rejects.toThrow(/not dead/);
    await expect(enableConsumer(stage.db, consumer.name)).rejects.toThrow(/not disabled/);
  });
});

test("a disabled consumer gets nothing until enabled, then all it missed", async () => {
  await stage.appendWidget("first");
  await pass();

  await disableConsumer(stage.db, consumer.name);
  expect((await state())?.status).toBe("disabled");
  await stage.appendWidget("while-disabled");
  await pass();
  expect(consumer.seen).toEqual(["first"]);

  await enableConsumer(stage.db, consumer.name);
  expect((await state())?.status).toBe("idle");
  await pass();
  expect(consumer.seen).toEqual(["first", "while-disabled"]);
});

describe("skipPoisonEvent", () => {
  test("moves the cursor past the failed event, later ones are delivered", async () => {
    consumer.poison.add("poison");
    await stage.appendWidgets("before", "poison", "after");
    await exhaustAttempts();
    expect(await state()).toMatchObject({ status: "dead", lastProcessedEventId: 1n });

    expect(await skipPoisonEvent(stage.db, consumer.name)).toMatchObject({
      status: "idle",
      attempts: 0,
      skippedEventId: 2n,
      lastProcessedEventId: 2n,
    });

    await pass();
    expect(consumer.seen).toEqual(["before", "after"]);
  });

  test("keeps ids between the cursor and the failed event as a pending gap", async () => {
    await stage.appendWidgets("one", "two", "three");
    // As after a halt at event 3 whose predecessor 2 was not visible during that pass.
    await stage.setState(consumer, {
      lastProcessedEventId: 1n,
      status: "dead",
      lastFailedEventId: 3n,
      pendingGaps: [],
    });

    expect(await skipPoisonEvent(stage.db, consumer.name)).toMatchObject({
      skippedEventId: 3n,
      lastProcessedEventId: 3n,
    });

    await pass();
    expect(consumer.seen).toEqual(["two"]);
  });

  test("skips nothing when the cursor is at the newest event", async () => {
    await stage.appendWidget("only-one");
    await pass();
    expect((await state())?.lastProcessedEventId).toBe(1n);

    expect(await skipPoisonEvent(stage.db, consumer.name)).toMatchObject({
      skippedEventId: null,
      lastProcessedEventId: 1n,
    });
  });
});

describe("a dead consumer re-arms itself after the cooldown", () => {
  test("not before the cooldown is over", async () => {
    await dieOn("poison");
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 0 });

    await pass();
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 0 });
  });

  test("then it retries the event in the same pass and dies again on it", async () => {
    await dieOn("poison");
    await cooldownElapses();

    // Re-installs the global if the runtime took it away, so the pass must not rely on it.
    await withoutAmbientTemporal(pass);
    expect(await state()).toMatchObject({ status: "idle", rearmCount: 1, attempts: 1 });

    await exhaustAttempts();
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 1 });
  });

  test("a delivery after the re-arm gives the next poison event a budget of its own", async () => {
    await dieOn("poison");
    consumer.poison.clear();
    await cooldownElapses();
    await pass();
    expect(await state()).toMatchObject({ status: "idle", rearmCount: 0 });
    expect(consumer.seen).toEqual(["poison"]);

    await dieOn("later-poison");
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 0 });
  });

  test("three times at most, then it stays dead", async () => {
    await dieOn("poison");
    for (let cycle = 1; cycle <= 3; cycle++) {
      await cooldownElapses();
      await pass();
      expect((await state())?.rearmCount).toBe(cycle);
      await exhaustAttempts();
    }
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 3 });

    await cooldownElapses();
    await pass();
    expect(await state()).toMatchObject({ status: "dead", rearmCount: 3 });
  });

  test("a dead consumer is counted once, not on every pass that finds it dead", async () => {
    const reported = () => stage.metric("kumiko_event_consumer_rearm_exhausted_total");
    const once = [{ type: "counter.inc", labels: { consumer: consumer.name } }];
    await dieOn("poison");
    await pass();
    expect(reported()).toMatchObject(once);
    await passes(stage.dispatcher, 5);
    expect(reported()).toMatchObject(once);
  });
});
