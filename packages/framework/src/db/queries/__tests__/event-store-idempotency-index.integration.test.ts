import { expect, test } from "bun:test";
import { createTestDb } from "@cosmicdrift/kumiko-testing/stack";
import { dbStage } from "../../__tests__/db-stage.ts";
import { asRawClient } from "../../query.ts";
import { ensureIdempotencyKeyIndex } from "../event-store-indexes.ts";

// The superuser, because one test edits the catalog.
const stage = dbStage({ applicationRole: false });
const sql = <T>(statement: string) => asRawClient(stage.unscopedDb).unsafe<T>(statement);
const indexIsValid = async () =>
  (
    await sql<{ indisvalid: boolean }>(
      "SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass('events_idempotency_uq')",
    )
  )[0]?.indisvalid;

test("repeated calls stay idempotent: the index ends up valid, no throw", async () => {
  await ensureIdempotencyKeyIndex(stage.unscopedDb);
  await ensureIdempotencyKeyIndex(stage.unscopedDb);
  expect(await indexIsValid()).toBe(true);
});

// Two pods booting against one database both build the index. A CONCURRENTLY build can raise a
// duplicate-relation error for the loser, which must not crash-loop its pod.
test("two racing boots don't throw", async () => {
  // Without the drop both calls would only take the IF NOT EXISTS path and never contend.
  await sql(`DROP INDEX CONCURRENTLY IF EXISTS "events_idempotency_uq"`);
  expect(await indexIsValid()).toBeUndefined();
  // A pool of its own, because a shared one could serialize both calls. A persistent database is
  // not dropped by cleanup(), which only closes this pool.
  const secondPod = await createTestDb({ dbName: stage.testDb.dbName, persistent: true });
  try {
    await Promise.all([stage.unscopedDb, secondPod.db].map((db) => ensureIdempotencyKeyIndex(db)));
    expect(await indexIsValid()).toBe(true);
  } finally {
    await secondPod.cleanup();
  }
});

test("an INVALID leftover from a killed CONCURRENTLY build gets dropped and rebuilt", async () => {
  await ensureIdempotencyKeyIndex(stage.unscopedDb);
  // No DDL leads to this state, so it is set in the catalog like a killed build leaves it.
  await sql(
    "UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'events_idempotency_uq'::regclass",
  );
  expect(await indexIsValid()).toBe(false);
  await ensureIdempotencyKeyIndex(stage.unscopedDb);
  expect(await indexIsValid()).toBe(true);
});
