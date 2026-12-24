// The event store is append-only for every role: only inside the maintenance helper may a statement
// change or remove its rows. Runs as superuser, so no policy hides a row from these statements.

import { beforeEach, describe, expect, test } from "bun:test";
import { archivedStreamsTable, archiveStream } from "../../event-store/archive.ts";
import { append } from "../../event-store/index.ts";
import { saveSnapshot, snapshotsTable } from "../../event-store/snapshot.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import {
  enableEsMaintenance,
  ensureEventStoreAppendOnlyGuard,
  withEsMaintenance,
} from "../queries/es-maintenance.ts";
import { asRawClient, transaction } from "../query.ts";
import { dbStage } from "./db-stage.ts";

const { admin } = TestUsers;
const stage = dbStage({ applicationRole: false, tables: [snapshotsTable, archivedStreamsTable] });
const db = () => stage.unscopedDb;
const run = (statement: string, runner: unknown = db()) => asRawClient(runner).unsafe(statement);
const DELETE_EVENTS = "DELETE FROM kumiko_events";
const BLOCKED = /is blocked/;

const stream = {
  aggregateId: generateId(),
  aggregateType: "guard-probe",
  tenantId: admin.tenantId,
};
const snapshotAndArchive = async (n: number) => {
  await saveSnapshot(db(), { ...stream, version: 1, state: { n } });
  await archiveStream(db(), { ...stream, archivedBy: admin.id, reason: `archived ${n}` });
};
beforeEach(async () => {
  await append(db(), {
    ...stream,
    expectedVersion: 0,
    type: "guard-probe.created",
    payload: {},
    metadata: { userId: admin.id },
  });
  await snapshotAndArchive(1);
});

const rowsIn = async (table: string) => (await run(`SELECT 1 FROM ${table}`)).length;
const eventsLeft = () => rowsIn("kumiko_events");

test.each([
  ["UPDATE kumiko_events SET type = 'x'", "kumiko_events", 1],
  ["DELETE FROM kumiko_events", "kumiko_events", 0],
  ["TRUNCATE kumiko_events", "kumiko_events", 0],
  ["DELETE FROM kumiko_snapshots", "kumiko_snapshots", 0],
  ["TRUNCATE kumiko_snapshots", "kumiko_snapshots", 0],
  ["DELETE FROM kumiko_archived_streams", "kumiko_archived_streams", 0],
  ["TRUNCATE kumiko_archived_streams", "kumiko_archived_streams", 0],
])("%s is blocked outside withEsMaintenance and runs inside", async (statement, table, left) => {
  await expect(run(statement)).rejects.toThrow(BLOCKED);
  expect(await rowsIn(table)).toBe(1);

  await withEsMaintenance(db(), (tx) => run(statement, tx));
  expect(await rowsIn(table)).toBe(left);
});

test("the inserts and upserts of normal operation stay free", async () => {
  await snapshotAndArchive(2);
  expect(await run("SELECT state FROM kumiko_snapshots")).toEqual([{ state: { n: 2 } }]);
  expect(await run("SELECT reason FROM kumiko_archived_streams")).toEqual([
    { reason: "archived 2" },
  ]);
});

test("installing the guard twice leaves two triggers per table", async () => {
  for (const table of ["kumiko_events", "kumiko_snapshots", "kumiko_archived_streams"] as const) {
    await ensureEventStoreAppendOnlyGuard(db(), table);
    await ensureEventStoreAppendOnlyGuard(db(), table);
    const triggers = await run(
      `SELECT 1 FROM pg_trigger WHERE tgrelid = '${table}'::regclass AND NOT tgisinternal`,
    );
    expect(triggers).toHaveLength(2);
  }
});

describe("the permission", () => {
  test("ends with the transaction of the helper", async () => {
    const setting = (runner: unknown) =>
      run(`SELECT coalesce(current_setting('kumiko.es_maintenance', true), '') AS on`, runner);

    expect(await withEsMaintenance(db(), setting)).toEqual([{ on: "on" }]);
    expect(await setting(db())).toEqual([{ on: "" }]);
    await expect(run(DELETE_EVENTS)).rejects.toThrow(BLOCKED);
  });

  test("a rolled-back helper removes nothing and leaves the lock closed", async () => {
    const aborted = withEsMaintenance(db(), async (tx) => {
      await run(DELETE_EVENTS, tx);
      throw new Error("abort");
    });
    await expect(aborted).rejects.toThrow("abort");
    expect(await eventsLeft()).toBe(1);
    await expect(run(DELETE_EVENTS)).rejects.toThrow(BLOCKED);
  });

  test("enableEsMaintenance covers its transaction, also after a nested helper", async () => {
    await transaction(db(), async (tx) => {
      await enableEsMaintenance(tx);
      await withEsMaintenance(tx, (inner) => run("SELECT 1", inner));
      await run(DELETE_EVENTS, tx);
    });
    expect(await eventsLeft()).toBe(0);
  });

  test("a helper on an open transaction takes it back afterwards", async () => {
    // The blocked statement aborts the transaction, so its COMMIT is refused by the server.
    const attempt = transaction(db(), async (tx) => {
      await withEsMaintenance(tx, (inner) => run(DELETE_EVENTS, inner));
      await expect(run("TRUNCATE kumiko_events", tx)).rejects.toThrow(BLOCKED);
    });
    await expect(attempt).rejects.toThrow(/already aborted/);
  });

  test("a helper on an open transaction takes it back after a caught error", async () => {
    const attempt = transaction(db(), async (tx) => {
      const failing = withEsMaintenance(tx, async () => {
        throw new Error("handler failed");
      });
      await expect(failing).rejects.toThrow("handler failed");
      await expect(run(DELETE_EVENTS, tx)).rejects.toThrow(BLOCKED);
    });
    await expect(attempt).rejects.toThrow(/already aborted/);
    expect(await eventsLeft()).toBe(1);
  });
});
