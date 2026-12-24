import { expect, test } from "bun:test";
import type { StoredEvent } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import type { EventConsumer } from "../event-dispatcher.ts";
import { restartConsumer } from "../event-dispatcher-admin.ts";
import { observer, passes, pipelineStage } from "./pipeline-stage.ts";

const stage = pipelineStage();
const { admin, otherTenant } = TestUsers;

const namesOf = (events: readonly StoredEvent[]) =>
  events.map((event) => String(event.payload["name"]));
const ofAdmin = (event: StoredEvent): boolean => event.tenantId === admin.tenantId;

// Holds back every event `isHeld` accepts until `release()`.
function holdingConsumer(
  name: string,
  isHeld: (event: StoredEvent) => boolean,
  options: { reason: string; stillBackingOff?: boolean; maxAttempts?: number },
) {
  let holding = true;
  const turns: string[][] = [];
  const delivered: string[] = [];
  const consumer: EventConsumer = {
    name,
    errorPolicy: { maxAttempts: options.maxAttempts },
    batchHandler: async (events, _ctx, turn) => {
      const held = events.filter((event) => holding && isHeld(event));
      turn.holdForRetry(
        held.map(({ id }) => id),
        options.reason,
        { stillBackingOff: options.stillBackingOff },
      );
      turns.push(namesOf(events));
      delivered.push(...namesOf(events.filter((event) => !held.includes(event))));
    },
    handler: async () => {
      throw new Error("per-event fallback must not run while the batch succeeds");
    },
  };
  return { consumer, turns, delivered, release: () => (holding = false) };
}

// Alternating tenants: each held admin event becomes a pending gap range of its own.
async function appendAlternating(count: number): Promise<void> {
  for (let n = 1; n <= count; n++) {
    await stage.appendWidget(`held ${n}`);
    await stage.appendWidget(`other ${n}`, otherTenant);
  }
}

test("a successful batch is one call, the cursor lands on its last event", async () => {
  const batches: string[][] = [];
  const consumer = observer("batch:success", {
    batchHandler: async (events) => void batches.push(namesOf(events)),
  });
  const dispatcher = await stage.dispatcherFor([consumer]);
  await stage.appendWidgets("one", "two", "three");

  const { byConsumer } = await dispatcher.runOnce();

  expect(batches).toEqual([["one", "two", "three"]]);
  expect(consumer.events).toEqual([]);
  expect(byConsumer[consumer.name]).toEqual({ processed: 3, failed: 0 });
  expect(await stage.stateOf(consumer)).toMatchObject({ status: "idle", lastProcessedEventId: 3n });
});

test("a failing batch falls back to the handler and dies at the poisoned event", async () => {
  const consumer = observer("batch:poison", {
    errorPolicy: { maxAttempts: 2 },
    batchHandler: async () => {
      throw new Error("batch always fails in this test");
    },
  });
  consumer.poison.add("second");
  const dispatcher = await stage.dispatcherFor([consumer]);
  await stage.appendWidgets("first", "second");

  const pass = async () => (await dispatcher.runOnce()).byConsumer[consumer.name];
  expect((await pass())?.failed).toBeGreaterThan(0);
  expect(await pass()).toBeDefined();

  expect(consumer.seen).toEqual(["first"]);
  expect(await stage.stateOf(consumer)).toMatchObject({ status: "dead", lastProcessedEventId: 1n });
});

test("a held event does not stop the turn and comes first until released", async () => {
  const { consumer, turns, release } = holdingConsumer(
    "batch:hold",
    (event) => event.payload["name"] === "held",
    { reason: "partition unavailable" },
  );
  const dispatcher = await stage.dispatcherFor([consumer]);
  await stage.appendWidgets("held", "passing");

  const { byConsumer } = await dispatcher.runOnce();
  expect(byConsumer[consumer.name]).toEqual({ processed: 1, failed: 1 });
  expect(await stage.stateOf(consumer)).toMatchObject({
    status: "idle",
    lastError: "partition unavailable",
  });

  await stage.appendWidget("later");
  await dispatcher.runOnce();
  release();
  await passes(dispatcher, 2);

  expect(turns).toEqual([["held", "passing"], ["held", "later"], ["held"]]);
  expect(await stage.stateOf(consumer)).toMatchObject({ lastError: null, attempts: 0 });
});

test("held events fill at most half a batch and hold back only their own tenant", async () => {
  const { consumer, turns, release } = holdingConsumer("batch:hold-cap", ofAdmin, {
    reason: "tenant index unavailable",
  });
  const dispatcher = await stage.dispatcherFor([consumer], { batchSize: 4 });
  await stage.appendWidgets("held 1", "held 2", "held 3");
  await stage.appendWidget("other 1", otherTenant);
  await dispatcher.runOnce();
  await stage.appendWidget("held 4");
  await stage.appendWidget("other 2", otherTenant);
  await dispatcher.runOnce();
  release();
  await passes(dispatcher, 3);

  expect(turns.slice(0, 2)).toEqual([
    ["held 1", "held 2", "held 3", "other 1"],
    ["held 1", "held 2", "other 2"],
  ]);
  expect(turns.slice(2).flat()).toEqual(["held 1", "held 2", "held 3", "held 4"]);
  expect((await stage.stateOf(consumer))?.lastError).toBeNull();
});

const AT_LIMIT = "3 pending gap ranges reached the limit of 2";

test("at the gap limit nothing new is taken until death; a restart delivers all", async () => {
  const { consumer, delivered, release } = holdingConsumer("batch:gap-limit", ofAdmin, {
    reason: "tenant index unavailable",
    maxAttempts: 2,
  });
  const dispatcher = await stage.dispatcherFor([consumer], { maxPendingGapRanges: 2 });
  await appendAlternating(3);
  await dispatcher.runOnce();
  const cursorAtLimit = (await stage.stateOf(consumer))?.lastProcessedEventId;
  expect(cursorAtLimit).toBeDefined();

  await stage.appendWidget("other 4", otherTenant);
  await dispatcher.runOnce();
  expect(await stage.stateOf(consumer)).toMatchObject({
    status: "idle",
    attempts: 1,
    lastProcessedEventId: cursorAtLimit,
    lastError: expect.stringContaining(AT_LIMIT),
  });

  await dispatcher.runOnce();
  const dead = await stage.stateOf(consumer);
  expect(dead).toMatchObject({ status: "dead", lastProcessedEventId: cursorAtLimit });
  expect(dead?.lastError).toContain(AT_LIMIT);
  expect(dead?.lastError).toContain(`held events of tenant ${admin.tenantId}`);
  const passedBefore = ["other 1", "other 2", "other 3"];
  expect(delivered).toEqual(passedBefore);

  release();
  await restartConsumer(stage.db, consumer.name);
  await passes(dispatcher, 2);

  expect(delivered).toEqual([...passedBefore, "held 1", "held 2", "held 3", "other 4"]);
  expect(await stage.stateOf(consumer)).toMatchObject({ status: "idle", lastError: null });
});

test("passes that only wait out a backoff at the gap limit are no failed attempts", async () => {
  const { consumer } = holdingConsumer("batch:gap-limit-backoff", ofAdmin, {
    reason: "tenant index backing off",
    stillBackingOff: true,
    maxAttempts: 2,
  });
  const dispatcher = await stage.dispatcherFor([consumer], { maxPendingGapRanges: 2 });
  await appendAlternating(3);
  await dispatcher.runOnce();
  await stage.appendWidget("other 4", otherTenant);

  await passes(dispatcher, 4);

  expect(await stage.stateOf(consumer)).toMatchObject({
    status: "idle",
    attempts: 0,
    lastError: expect.stringContaining(AT_LIMIT),
  });
});

test("with two holding tenants lastError names the event the cursor stops at", async () => {
  const consumer = observer("batch:hold-reasons", {
    batchHandler: async (events, _ctx, turn) => {
      const idsWhere = (wanted: boolean) =>
        events.filter((event) => ofAdmin(event) === wanted).map(({ id }) => id);
      turn.holdForRetry(idsWhere(false), "reason of the other tenant");
      turn.holdForRetry(idsWhere(true), "reason of the admin tenant");
    },
  });
  const dispatcher = await stage.dispatcherFor([consumer]);
  await appendAlternating(1);

  await dispatcher.runOnce();

  expect((await stage.stateOf(consumer))?.lastError).toBe("reason of the admin tenant");
});
