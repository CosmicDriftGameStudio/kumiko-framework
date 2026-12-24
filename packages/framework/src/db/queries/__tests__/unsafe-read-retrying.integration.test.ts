// The SELECT helpers of event-store.ts and projection-rebuild.ts run through unsafeReadRetrying;
// this proves the retry with a real captured driver error. Writes and the FOR UPDATE reads inside
// transaction() stay out of scope: unretried by design.

import { beforeAll, expect, test } from "bun:test";
import {
  captureClosedConnectionError,
  type FakePooledClient,
  fakePooledClientFailingWith,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  selectAggregateMaxVersion,
  selectEventsHighWaterMark,
  selectNextEventIdAfter,
  selectStreamMaxVersion,
} from "../event-store.ts";
import {
  countSubscribedEvents,
  selectEventsForProjectionRebuildBatch,
} from "../projection-rebuild.ts";

type Read = (db: FakePooledClient) => Promise<unknown>;

let closedConnection: unknown;
beforeAll(async () => {
  closedConnection = await captureClosedConnectionError();
});

const types = ["user"];
const subscribed = ["user:created"];
const event = { id: "1", type: "created" };
const readStream: Read = (db) => selectStreamMaxVersion(db, "agg1", "t1");
const readBatch: Read = (db) =>
  selectEventsForProjectionRebuildBatch(db, types, subscribed, 0n, 100);

test.each<[string, Read, Record<string, unknown>, unknown]>([
  ["selectStreamMaxVersion", readStream, { v: 5 }, 5],
  ["selectAggregateMaxVersion", (db) => selectAggregateMaxVersion(db, "agg1"), { v: 7 }, 7],
  ["selectEventsHighWaterMark", (db) => selectEventsHighWaterMark(db), { max: 42n }, 42n],
  ["selectNextEventIdAfter", (db) => selectNextEventIdAfter(db, 42n), { id: 43n }, 43n],
  ["selectEventsForProjectionRebuildBatch", readBatch, event, [expect.objectContaining(event)]],
  ["countSubscribedEvents", (db) => countSubscribedEvents(db, types, subscribed), { n: 12n }, 12n],
])("%s repeats the same read once and answers", async (_helper, read, row, answer) => {
  const db = fakePooledClientFailingWith([closedConnection], row);
  expect(await read(db)).toEqual(answer);
  expect(db.calls).toHaveLength(2);
  expect(db.calls[0]).toEqual(db.calls[1]);
});

test("gives up after exhausting pool-bounded retries (max: 1 → 3 total calls)", async () => {
  const db = fakePooledClientFailingWith(Array(3).fill(closedConnection), { v: 5 });
  await expect(readStream(db)).rejects.toBe(closedConnection);
  expect(db.calls).toHaveLength(3);
});
