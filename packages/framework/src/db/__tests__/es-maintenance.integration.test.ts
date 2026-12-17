import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { TenantId } from "../../engine/types/index.ts";
import { archiveStream } from "../../event-store/archive.ts";
import { append } from "../../event-store/index.ts";
import { saveSnapshot } from "../../event-store/snapshot.ts";
import { ensureTemporalPolyfill } from "../../time/polyfill.ts";
import { generateId as uuid } from "../../utils/index.ts";
import {
  enableEsMaintenance,
  ensureEventStoreAppendOnlyGuard,
  withEsMaintenance,
} from "../queries/es-maintenance.ts";
import { asRawClient, transaction } from "../query.ts";
import { type BunTestDb, createTestDb } from "./query/bun-test-db.ts";

let bun: BunTestDb;
const tenant = uuid() as TenantId;

async function count(table: string): Promise<number> {
  const rows = await asRawClient(bun.db).unsafe<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table}`,
  );
  return rows[0]?.n ?? 0;
}

async function seed(): Promise<string> {
  const aggregateId = uuid();
  await append(bun.db, {
    aggregateId,
    aggregateType: "guard-probe",
    tenantId: tenant,
    expectedVersion: 0,
    type: "guard-probe.created",
    payload: {},
    metadata: { userId: uuid() },
  });
  await saveSnapshot(bun.db, {
    aggregateId,
    tenantId: tenant,
    aggregateType: "guard-probe",
    version: 1,
    state: { n: 1 },
  });
  await archiveStream(bun.db, {
    tenantId: tenant,
    aggregateId,
    aggregateType: "guard-probe",
    archivedBy: uuid(),
  });
  return aggregateId;
}

beforeAll(async () => {
  await ensureTemporalPolyfill();
  bun = await createTestDb();
});

afterAll(async () => {
  await bun.cleanup();
});

beforeEach(async () => {
  await withEsMaintenance(bun.db, (tx) =>
    asRawClient(tx).unsafe(
      `TRUNCATE kumiko_events, kumiko_snapshots, kumiko_archived_streams RESTART IDENTITY`,
    ),
  );
});

const ALL_TABLES = ["kumiko_events", "kumiko_snapshots", "kumiko_archived_streams"] as const;

const BLOCKED = [
  { table: "kumiko_events", statement: "UPDATE kumiko_events SET type = 'x'" },
  { table: "kumiko_events", statement: "DELETE FROM kumiko_events" },
  { table: "kumiko_events", statement: "TRUNCATE kumiko_events" },
  { table: "kumiko_snapshots", statement: "DELETE FROM kumiko_snapshots" },
  { table: "kumiko_snapshots", statement: "TRUNCATE kumiko_snapshots" },
  { table: "kumiko_archived_streams", statement: "DELETE FROM kumiko_archived_streams" },
  { table: "kumiko_archived_streams", statement: "TRUNCATE kumiko_archived_streams" },
] as const;

describe("event-store append-only trigger", () => {
  test.each(BLOCKED)("blocks $statement outside the helper", async ({ table, statement }) => {
    await seed();
    await expect(asRawClient(bun.db).unsafe(statement)).rejects.toThrow(/is blocked/);
    expect(await count(table)).toBe(1);
  });

  test.each(BLOCKED)("allows $statement inside withEsMaintenance", async ({ table, statement }) => {
    await seed();
    await withEsMaintenance(bun.db, (tx) => asRawClient(tx).unsafe(statement));
    // The UPDATE keeps the row, the others remove it.
    expect(await count(table)).toBe(statement.startsWith("UPDATE") ? 1 : 0);
  });

  test("INSERT and the upserts of normal operation stay free", async () => {
    const aggregateId = await seed();
    await saveSnapshot(bun.db, {
      aggregateId,
      tenantId: tenant,
      aggregateType: "guard-probe",
      version: 1,
      state: { n: 2 },
    });
    await archiveStream(bun.db, {
      tenantId: tenant,
      aggregateId,
      aggregateType: "guard-probe",
      archivedBy: uuid(),
      reason: "again",
    });
    expect(await count("kumiko_snapshots")).toBe(1);
    expect(await count("kumiko_archived_streams")).toBe(1);
  });

  test("the setting ends with the transaction", async () => {
    const raw = asRawClient(bun.db);
    const read = `SELECT current_setting('kumiko.es_maintenance', true) AS v`;
    await withEsMaintenance(bun.db, async (tx) => {
      const inside = await asRawClient(tx).unsafe<{ v: string | null }>(read);
      expect(inside[0]?.v).toBe("on");
    });
    const after = await raw.unsafe<{ v: string | null }>(read);
    expect(after[0]?.v === null || after[0]?.v === "").toBe(true);
    await seed();
    await expect(raw.unsafe("DELETE FROM kumiko_events")).rejects.toThrow(/is blocked/);
  });

  test("a rolled-back transaction does not leave the lock open", async () => {
    await seed();
    await expect(
      withEsMaintenance(bun.db, async (tx) => {
        await asRawClient(tx).unsafe("DELETE FROM kumiko_events");
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    expect(await count("kumiko_events")).toBe(1);
  });

  test("enableEsMaintenance on an open transaction covers its statements", async () => {
    await seed();
    await transaction(bun.db, async (tx) => {
      await enableEsMaintenance(tx);
      await asRawClient(tx).unsafe("DELETE FROM kumiko_events");
    });
    expect(await count("kumiko_events")).toBe(0);
  });

  test("withEsMaintenance on a transaction handle gives the lock back afterwards", async () => {
    await seed();
    // The blocked statement aborts the transaction, so its COMMIT is refused by the server.
    await expect(
      transaction(bun.db, async (tx) => {
        await withEsMaintenance(tx, (inner) =>
          asRawClient(inner).unsafe("DELETE FROM kumiko_events"),
        );
        await expect(asRawClient(tx).unsafe("TRUNCATE kumiko_events")).rejects.toThrow(
          /is blocked/,
        );
      }),
    ).rejects.toThrow(/already aborted/);
  });

  test("withEsMaintenance on a transaction handle gives the lock back after a caught JS error", async () => {
    await seed();
    await transaction(bun.db, async (tx) => {
      await expect(
        withEsMaintenance(tx, async () => {
          throw new Error("handler failed");
        }),
      ).rejects.toThrow("handler failed");
      await expect(asRawClient(tx).unsafe("DELETE FROM kumiko_events")).rejects.toThrow(
        /is blocked/,
      );
    }).catch(() => undefined);
    expect(await count("kumiko_events")).toBe(1);
  });

  test("a nested helper keeps the outer enableEsMaintenance active", async () => {
    await seed();
    await transaction(bun.db, async (tx) => {
      await enableEsMaintenance(tx);
      await withEsMaintenance(tx, (inner) => asRawClient(inner).unsafe("SELECT 1"));
      await asRawClient(tx).unsafe("DELETE FROM kumiko_events");
    });
    expect(await count("kumiko_events")).toBe(0);
  });

  test("installing the guard twice leaves two triggers per table", async () => {
    for (const table of ALL_TABLES) {
      await ensureEventStoreAppendOnlyGuard(bun.db, table);
      await ensureEventStoreAppendOnlyGuard(bun.db, table);
      const rows = await asRawClient(bun.db).unsafe<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = '${table}'::regclass AND NOT tgisinternal`,
      );
      expect(rows[0]?.n).toBe(2);
    }
  });
});
