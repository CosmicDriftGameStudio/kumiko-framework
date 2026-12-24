// The database clock as handlers read it: the transaction start, as precise as events.created_at.

import { expect, test } from "bun:test";
import { TestUsers } from "../../seeding/seed-users.ts";
import { queryDatabaseNow, readDatabaseNow } from "../queries/database-now.ts";
import { executeRawQueryRead } from "../queries/raw-sql.ts";
import { transaction } from "../query.ts";
import { dbStage, tenantDbOf } from "./db-stage.ts";

const stage = dbStage();

test("returns the database time as a Date", async () => {
  const before = Date.now();
  const now = await readDatabaseNow(tenantDbOf(stage.db, TestUsers.admin));
  expect(now).toBeInstanceOf(Date);
  expect(Math.abs(now.getTime() - before)).toBeLessThan(5_000);
});

test("is the transaction start: later reads agree with it and with now() in ms", async () => {
  await transaction(stage.unscopedDb, async (tx) => {
    const db = tenantDbOf(tx, TestUsers.admin);
    const first = await readDatabaseNow(db);
    await executeRawQueryRead(tx, "SELECT pg_sleep(0.05)");
    expect(await readDatabaseNow(db)).toEqual(first);
    expect(await queryDatabaseNow(tx)).toEqual(first);
    const now = "SELECT now()::timestamptz(3) AS rounded";
    expect(await executeRawQueryRead<{ rounded: Date }>(tx, now)).toEqual([{ rounded: first }]);
  });
});
