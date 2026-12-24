// Which append wins when several writers share a stream: ctx.events.unsafeAppend, tryAppend and
// fetchForWriting, each called from a write handler over HTTP.
import { describe, expect, test } from "bun:test";
import { createBarrier, storedEvents, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import type { HandlerContext } from "../../engine/index.ts";
import { UnprocessableError } from "../../errors/index.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, saveWidget } from "./pipeline-stage.ts";

const CREATED = "widget.created";
const ITEM_ADDED = "stage:event:item-added";
const CHECKED_OUT = "stage:event:checked-out";
const FOREIGN = "reservation:event:created";

const stage = pipelineStage({
  events: {
    itemAdded: z.object({ sku: z.string() }),
    checkedOut: z.object({ totalCents: z.number() }),
  },
});

const widget = (aggregateId: string) => ({ aggregateId, aggregateType: "widget" });
const added = (sku: string) => ({ type: ITEM_ADDED, payload: { sku } });
const checkedOut = { type: CHECKED_OUT, payload: { totalCents: 4200 } };
const typesOf = (events: readonly { type: string }[]) => events.map(({ type }) => type);
/** "version type" of every stored event of the aggregate. */
const storedOf = async (aggregateId: string) =>
  (await storedEvents(stage.db, { aggregateId })).map(({ version, type }) => `${version} ${type}`);

async function expectVersionConflict(response: Response, expectedVersion: number) {
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: {
      code: "version_conflict",
      details: { expectedVersion, currentVersion: expectedVersion + 1 },
    },
  });
}

describe("ctx.events.unsafeAppend", () => {
  const writersBlockedOnRowLock = () =>
    executeRawQuery(
      stage.db,
      `SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND wait_event = 'transactionid'`,
    );

  test.each([1, 2, 3])("round %i: the loser's 409 carries the winner's version", async () => {
    const aggregateId = generateId();
    const blindAppend = ({ events }: HandlerContext, sku: string) =>
      events.unsafeAppend({
        ...widget(aggregateId),
        ...added(sku),
        blindAppendReason: "both append an independent item; the unique index alone orders them",
      });
    const firstAppended = createBarrier({ expected: 2 });
    const firstMayCommit = Promise.withResolvers<void>();

    const first = stage.attempt(async (ctx) => {
      await blindAppend(ctx, "first");
      await firstAppended.arrive();
      await firstMayCommit.promise;
    });
    await firstAppended.arrive();
    const second = stage.attempt((ctx) => blindAppend(ctx, "second"));
    try {
      await waitFor(async () => (await writersBlockedOnRowLock()).length > 0, {
        delays: Array.from({ length: 100 }, () => 50),
      });
    } finally {
      firstMayCommit.resolve();
    }

    expect((await first).status).toBe(200);
    await expectVersionConflict(await second, 0);
    expect(await storedOf(aggregateId)).toEqual([`1 ${ITEM_ADDED}`]);
  });

  /** Another write commits after the handler read the stream version and before it appends. */
  async function appendAfterStaleRead(
    aggregateId: string,
    expectation: (version: number) => { expectedVersion: number } | { blindAppendReason: string },
  ): Promise<Response> {
    return stage.attempt(async ({ events }) => {
      const staleVersion = await events.streamVersion(aggregateId);
      await stage.inHandler((winner) =>
        winner.events.unsafeAppend({
          ...widget(aggregateId),
          ...added("winner"),
          expectedVersion: 0,
        }),
      );
      await events.unsafeAppend({
        ...widget(aggregateId),
        ...added("stale"),
        ...expectation(staleVersion),
      });
    });
  }

  test("a pinned append fails when another write committed after the read", async () => {
    const id = generateId();
    const response = await appendAfterStaleRead(id, (expectedVersion) => ({ expectedVersion }));

    await expectVersionConflict(response, 0);
    expect(await storedOf(id)).toEqual([`1 ${ITEM_ADDED}`]);
  });

  test("a blind append with a reason lands after the same interleaving", async () => {
    const id = generateId();
    const response = await appendAfterStaleRead(id, () => ({
      blindAppendReason: "the contrast case appends an item without looking at the stream it read",
    }));

    expect(response.status).toBe(200);
    expect(await storedOf(id)).toEqual([`1 ${ITEM_ADDED}`, `2 ${ITEM_ADDED}`]);
  });

  type Append = (events: HandlerContext["events"], id: string) => Promise<unknown>;
  test.each<[string, string, Append]>([
    [
      "without expectedVersion or blindAppendReason",
      "state the concurrency expectation",
      (events, id) =>
        // @ts-expect-error append without a concurrency expectation must not compile
        events.unsafeAppend({ ...widget(id), ...added("a") }),
    ],
    [
      "with a placeholder blindAppendReason",
      "is a placeholder",
      (events, id) =>
        events.unsafeAppend({ ...widget(id), ...added("a"), blindAppendReason: "todo" }),
    ],
    [
      "with a negative expectedVersion",
      "must be a non-negative integer, got -1",
      (events, id) => events.unsafeAppend({ ...widget(id), ...added("a"), expectedVersion: -1 }),
    ],
  ])("an append %s is rejected", async (_, message, append) => {
    const id = generateId();
    const response = await stage.attempt(({ events }) => append(events, id));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: "internal_error", message: expect.stringContaining(message) },
    });
    expect(await storedOf(id)).toEqual([]);
  });
});

describe("ctx.events.tryAppend", () => {
  // The widget is written afterwards: it lands only if a lost append left the transaction usable.
  const tryAppendThenSave = (aggregateId: string, name: string) =>
    stage.attempt(async ({ events, db }, user) => {
      const result = await events.tryAppend({
        ...widget(aggregateId),
        ...added(name),
        blindAppendReason: "blind writers race on purpose; a lost append must not poison the rest",
      });
      await saveWidget(name, user, db);
      return { ok: result.ok, version: result.ok ? result.event.version : null };
    });

  test("the first append on a fresh aggregate answers with the stored event", async () => {
    const aggregateId = generateId();
    const response = await tryAppendThenSave(aggregateId, "hello");

    expect(await response.json()).toMatchObject({ data: { ok: true, version: 1 } });
    expect(await storedEvents(stage.db, { aggregateId })).toMatchObject([
      { payload: { sku: "hello" } },
    ]);
    expect(await stage.widgetNames()).toEqual(["hello"]);
  });

  // Many rounds: only two transactions reading the same version conflict, and that interleaving
  // cannot be forced through the public interface.
  test("20 rounds of concurrent writers: a lost append never poisons its transaction", async () => {
    for (let round = 0; round < 20; round++) {
      const aggregateId = generateId();
      const name = `round-${round}`;
      const responses = await Promise.all(
        Array.from({ length: 3 }, () => tryAppendThenSave(aggregateId, name)),
      );

      expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
      const answers = await Promise.all(responses.map((response) => response.json()));
      expect(answers.every(({ isSuccess }) => isSuccess)).toBe(true);
      const landed = answers.filter(({ data }) => data.ok);
      // Writers that did not overlap may all succeed, at versions of their own.
      expect(landed.length).toBeGreaterThanOrEqual(1);
      expect(await storedOf(aggregateId)).toHaveLength(landed.length);
      expect(await stage.widgetNames({ name })).toEqual([name, name, name]);
    }
  });
});

describe("ctx.events.fetchForWriting", () => {
  const addAll = (id: string, skus: readonly string[], expectedVersion?: number) =>
    stage.attempt(async ({ events }) => {
      const stream = await events.fetchForWriting({
        ...widget(id),
        ...(expectedVersion !== undefined && { expectedVersion }),
      });
      for (const sku of skus) await stream.appendOne(added(sku));
      return stream.version;
    });
  const plantForeignEvent = (aggregateId: string) =>
    stage.append(FOREIGN, { aggregateId, expectedVersion: 1 });

  test.each([
    { before: [], skus: ["a", "b"] },
    { before: [CREATED], skus: ["a"] },
    { before: [CREATED], skus: ["a", "b", "c"] },
    { before: [CREATED, FOREIGN], skus: ["a"] },
    { before: [CREATED, FOREIGN], skus: ["a", "b"] },
  ])("after $before it appends $skus at the next versions", async ({ before, skus }) => {
    const id = before.length > 0 ? await stage.appendWidget("a") : generateId();
    if (before.length > 1) await plantForeignEvent(id);
    const response = await addAll(id, skus);

    const types = [...before, ...skus.map(() => ITEM_ADDED)];
    expect(await response.json()).toMatchObject({ isSuccess: true, data: types.length });
    expect(await storedOf(id)).toEqual(types.map((type, index) => `${index + 1} ${type}`));
  });

  test("a wrong expectedVersion conflicts before any write, a matching one goes", async () => {
    const id = await stage.appendWidget("a");

    await expectVersionConflict(await addAll(id, ["pear"], 0), 0);
    expect(await storedOf(id)).toEqual([`1 ${CREATED}`]);

    expect((await addAll(id, ["peach"], 1)).status).toBe(200);
    expect(await storedOf(id)).toEqual([`1 ${CREATED}`, `2 ${ITEM_ADDED}`]);
  });

  test("a write between fetch and appendOne fails the handle's append", async () => {
    const id = await stage.appendWidget("a");
    const response = await stage.attempt(async ({ events }) => {
      const stream = await events.fetchForWriting(widget(id));
      await addAll(id, ["winner"]);
      await stream.appendOne(added("loser"));
    });

    await expectVersionConflict(response, 1);
    expect(await storedEvents(stage.db, { aggregateId: id })).toMatchObject([
      { version: 1 },
      { version: 2, payload: { sku: "winner" } },
    ]);
  });

  test("a rule on the handle's events refuses the write", async () => {
    const id = await stage.appendWidget("a");
    await stage.inHandler(async ({ events }) =>
      (await events.fetchForWriting(widget(id))).appendOne(checkedOut),
    );
    const late = await stage.attempt(async ({ events }) => {
      const stream = await events.fetchForWriting(widget(id));
      if (typesOf(stream.events).includes(CHECKED_OUT)) {
        throw new UnprocessableError("already_checked_out");
      }
      await stream.appendOne(added("late"));
    });

    expect(await late.json()).toMatchObject({ isSuccess: false, error: { code: "unprocessable" } });
    expect(await storedOf(id)).toEqual([`1 ${CREATED}`, `2 ${CHECKED_OUT}`]);
  });

  test("another aggregateType on the same id is left out, by ctx.events.load too", async () => {
    const id = await stage.appendWidget("a");
    const { createdAt: asOf } = await plantForeignEvent(id);
    const seen = await stage.inHandler(async ({ events }) => {
      const stream = await events.fetchForWriting(widget(id));
      const { aggregateType } = widget(id);
      return {
        handle: typesOf(stream.events),
        hasForeign: stream.hasEvent(FOREIGN),
        loaded: typesOf(await events.load(id, { aggregateType })),
        loadedAsOf: typesOf(await events.load(id, { aggregateType, asOf })),
      };
    });

    expect(await storedOf(id)).toEqual([`1 ${CREATED}`, `2 ${FOREIGN}`]);
    expect(seen).toEqual({
      handle: [CREATED],
      hasForeign: false,
      loaded: [CREATED],
      loadedAsOf: [CREATED],
    });
  });

  test("hasEvent answers from the stream as it was fetched", async () => {
    const id = await stage.appendWidget("a");
    const seen = await stage.inHandler(async ({ events }) => {
      const stream = await events.fetchForWriting(widget(id));
      const before = stream.hasEvent(CHECKED_OUT);
      await stream.appendOne(checkedOut);
      const refetched = await events.fetchForWriting(widget(id));
      return {
        before,
        after: stream.hasEvent(CHECKED_OUT),
        refetched: refetched.hasEvent(CHECKED_OUT),
      };
    });

    expect(seen).toEqual({ before: false, after: false, refetched: true });
  });
});
