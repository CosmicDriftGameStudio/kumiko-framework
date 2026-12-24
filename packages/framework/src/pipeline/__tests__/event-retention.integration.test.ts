import { describe, expect, test } from "bun:test";
import {
  sharedWidgetEntity,
  sharedWidgetTable,
  storedEvents,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertConsumerIfAbsent } from "../../db/queries/event-consumer.ts";
import { selectMany } from "../../db/query.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { archivedStreamsTable, archiveStream, snapshotsTable } from "../../event-store/index.ts";
import { saveSnapshot } from "../../event-store/snapshot.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { SHARED_INSTANCE_SENTINEL } from "../event-consumer-state.ts";
import { disableConsumer } from "../event-dispatcher-admin.ts";
import { ConsumerLagError, pruneEvents } from "../event-retention.ts";
import { pipelineStage, projectionObserver } from "./pipeline-stage.ts";

type PruneOptions = Parameters<typeof pruneEvents>[1];

const consumer = projectionObserver("observer");
const stage = pipelineStage({ observers: [consumer] });
const admin = TestUsers.admin;

const daysAgo = (days: number) => Temporal.Now.instant().subtract({ hours: days * 24 });
const aged = <T>(write: () => Promise<T>, days = 10) => writtenAt(daysAgo(days), write);
const agedEvent = (type: string, event: Parameters<typeof stage.append>[1] = {}) =>
  aged(() => stage.append(type, event));

const pruneNow = (options: Partial<PruneOptions> = {}) =>
  pruneEvents(stage.db, { olderThanDays: 7, aggregateTypes: ["obsolete"], ...options });
// As in production, the active consumers have read the events before the prune.
const prune = async (options: Partial<PruneOptions> = {}) => {
  await stage.dispatcher.runOnce();
  return pruneNow(options);
};
// The observer is not run here, so at cursor 0 it would block every prune.
const withoutConsumer = () => disableConsumer(stage.db, consumer.name);
const remainingTypes = async () => (await storedEvents(stage.db, {})).map(({ type }) => type);
const eventCountOf = async (aggregateId: string) =>
  (await storedEvents(stage.db, { aggregateId })).length;

describe("only streams of the named types whose newest event is older than the cutoff go", () => {
  test("other aggregate types survive, on their own stream and on a shared one", async () => {
    await withoutConsumer();
    const aggregateId = generateId();
    await agedEvent("obsolete.v1");
    await agedEvent("widget.legacy");
    await agedEvent("obsolete.shared", { aggregateId });
    await agedEvent("widget.shared", { aggregateId, expectedVersion: 1 });

    expect(await prune()).toMatchObject({ deletedCount: 2, aggregateTypes: ["obsolete"] });
    expect(await remainingTypes()).toEqual(["widget.legacy", "widget.shared"]);
  });

  test("fresh events stay", async () => {
    await withoutConsumer();
    await stage.append("obsolete.fresh");
    await agedEvent("obsolete.stale");

    expect((await prune()).deletedCount).toBe(1);
    expect(await remainingTypes()).toEqual(["obsolete.fresh"]);
  });

  test("a dry run counts and deletes nothing", async () => {
    await withoutConsumer();
    await agedEvent("obsolete.drain");

    expect(await prune({ dryRun: true })).toMatchObject({ deletedCount: 1, dryRun: true });
    expect(await remainingTypes()).toEqual(["obsolete.drain"]);
  });

  test("aggregateIds narrows it to those streams", async () => {
    await withoutConsumer();
    const { aggregateId } = await agedEvent("obsolete.a");
    await agedEvent("obsolete.b");

    expect((await prune({ aggregateIds: [aggregateId] })).deletedCount).toBe(1);
    expect(await remainingTypes()).toEqual(["obsolete.b"]);
  });

  test("nothing old enough deletes nothing", async () => {
    const result = await prune({ olderThanDays: 365, aggregateTypes: ["widget"] });
    expect(result.deletedCount).toBe(0);
  });
});

describe("a stream goes as a whole", () => {
  const widgets = createEventStoreExecutor(sharedWidgetTable, sharedWidgetEntity, {
    entityName: "widget",
  });
  const rename = async (id: string, name: string) => {
    const tenantDb = createTenantDb({ db: stage.db, tenantId: admin.tenantId });
    const skipLock = { skipOptimisticLock: true };
    const updated = await widgets.update({ id, changes: { name } }, admin, tenantDb, skipLock);
    expect(updated.isSuccess).toBe(true);
  };
  const pruneWidgets = (options: Partial<PruneOptions> = {}) =>
    prune({ olderThanDays: 5, aggregateTypes: ["widget"], ...options });

  test("one newer event keeps the older ones", async () => {
    await withoutConsumer();
    const activeId = await aged(() => stage.appendWidget("active"));
    await rename(activeId, "active-renamed");
    const staleId = await aged(() => stage.appendWidget("stale"));

    expect((await pruneWidgets()).deletedCount).toBe(1);
    expect(await eventCountOf(activeId)).toBe(2);
    expect(await eventCountOf(staleId)).toBe(0);
  });

  test("batchSize never splits one; the stream with the lowest event id goes first", async () => {
    await withoutConsumer();
    const longId = await aged(() => stage.appendWidget("long"));
    await aged(() => rename(longId, "long-1"));
    await aged(() => rename(longId, "long-2"));
    const shortId = await aged(() => stage.appendWidget("short"));

    expect((await pruneWidgets({ batchSize: 1 })).deletedCount).toBe(3);
    expect(await eventCountOf(longId)).toBe(0);
    expect(await eventCountOf(shortId)).toBe(1);

    expect((await pruneWidgets({ batchSize: 1 })).deletedCount).toBe(1);
    expect(await eventCountOf(shortId)).toBe(0);
  });

  test("its snapshot and archive marker go with it, those of a kept stream stay", async () => {
    await withoutConsumer();
    const { aggregateId: prunedId } = await agedEvent("widget.legacy");
    const { aggregateId: keptId } = await stage.append("widget.legacy");
    for (const aggregateId of [prunedId, keptId]) {
      const stream = { aggregateId, tenantId: admin.tenantId, aggregateType: "widget" };
      const state = { version: 1, state: { name: "x" }, snapshotVersion: 1 };
      await saveSnapshot(stage.db, { ...stream, ...state });
      await archiveStream(stage.db, { ...stream, archivedBy: "ops" });
    }

    await pruneWidgets({ olderThanDays: 7 });

    expect(await selectMany(stage.db, snapshotsTable)).toMatchObject([{ aggregateId: keptId }]);
    expect(await selectMany(stage.db, archivedStreamsTable)).toMatchObject([
      { aggregateId: keptId },
    ]);
  });
});

describe("a consumer that has not seen the events blocks the prune", () => {
  const pruneWidgets = (options: Partial<PruneOptions> = {}) =>
    pruneNow({ aggregateTypes: ["widget"], ...options });
  const agedWidget = (name: string) => aged(() => stage.appendWidget(name), 30);

  test("while it is active", async () => {
    for (const name of ["one", "two", "three"]) await agedWidget(name);
    await stage.dispatcher.runOnce();
    await stage.setState(consumer, { lastProcessedEventId: 1n });
    await expect(pruneWidgets()).rejects.toThrow(ConsumerLagError);
  });

  test("not when it is disabled", async () => {
    await agedWidget("solo");
    await withoutConsumer();
    await stage.dispatcher.runOnce();
    expect((await pruneWidgets()).deletedCount).toBe(1);
  });

  describe("with rows a renamed projection and a dropped catch-up job left behind", () => {
    // Rows of undeclared consumers count as abandoned after 7 days without a change.
    async function insertRowUntouchedFor(name: string, days: number): Promise<void> {
      await insertConsumerIfAbsent(stage.db, name, SHARED_INSTANCE_SENTINEL);
      await stage.setState({ name }, { updatedAt: daysAgo(days) });
    }
    async function caughtUpWithStaleRows(): Promise<void> {
      await agedWidget("aged");
      await stage.dispatcher.runOnce();
      await insertRowUntouchedFor("stage:projection:removed-observer", 8);
      await insertRowUntouchedFor("job:stage:job:removed-catch-up", 8);
    }
    const pruneWithRegistry = () => pruneWidgets({ registry: stage.stack.registry });
    async function expectBlockedBy(laggingConsumer: string): Promise<void> {
      const pruning = pruneWithRegistry();
      await expect(pruning).rejects.toThrow(ConsumerLagError);
      await expect(pruning).rejects.toMatchObject({ laggingConsumer });
    }

    test("the registry tells they are abandoned, without it they block", async () => {
      await caughtUpWithStaleRows();
      await expect(pruneWidgets()).rejects.toThrow(ConsumerLagError);

      expect((await pruneWithRegistry()).deletedCount).toBe(1);
      expect(await remainingTypes()).toEqual([]);
    });

    test("a registered consumer still blocks", async () => {
      await caughtUpWithStaleRows();
      await stage.setState(consumer, { lastProcessedEventId: 0n });
      await expectBlockedBy(consumer.name);
    });

    // Another process, such as an old pod during a rollout, may still drive the first one.
    test.each([
      ["an undeclared projection that moved 6 days ago", "stage:projection:other-process", 6],
      ["a row that is neither projection nor job", "system:consumer:retired", 8],
    ])("%s still blocks", async (_case, name, untouchedDays) => {
      await caughtUpWithStaleRows();
      await insertRowUntouchedFor(name, untouchedDays);
      await expectBlockedBy(name);
    });
  });
});

test("a prune without cutoff, without types or with an empty id list is refused", async () => {
  const { db } = stage;
  await expect(pruneEvents(db, { aggregateTypes: ["widget"] })).rejects.toThrow(/olderThan/);
  await expect(prune({ aggregateIds: [] })).rejects.toThrow("aggregateIds");
  // JS callers and JSON-configured cron jobs get past the compiler.
  const untyped = { olderThanDays: 7 } as unknown as PruneOptions;
  await expect(pruneEvents(db, untyped)).rejects.toThrow(/aggregateTypes/);
});
