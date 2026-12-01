// A keyed seed runs until it reports "done"; the marker is a boot-seed:<key> row in
// kumiko_es_operations. Real Postgres + Redis, real runProdApp boots.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createDbConnection } from "@cosmicdrift/kumiko-framework/db";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import {
  createArchivedStreamsTable,
  createEventsTable,
} from "@cosmicdrift/kumiko-framework/event-store";
import {
  createEventConsumerStateTable,
  createProjectionStateTable,
} from "@cosmicdrift/kumiko-framework/pipeline";
import {
  type ProdAppHandle,
  type ProdSeedEntry,
  type ProdSeedFn,
  runProdApp,
} from "../run-prod-app.ts";

const noAppEnvSchema = composeEnvSchema({ features: [] });

const TEST_DB = `kumiko_runprod_keyedseeds_${Date.now().toString(36)}`;
const ADMIN_URL = process.env["TEST_DATABASE_URL"] ?? "";
const TEST_DB_URL = ADMIN_URL.replace(/\/[^/]+$/, `/${TEST_DB}`);

const handles: ProdAppHandle[] = [];

function boot(seeds: readonly ProdSeedEntry[]): Promise<ProdAppHandle> {
  return runProdApp({
    rowLevelSecurity: "off",
    features: [],
    envSource: {
      DATABASE_URL: TEST_DB_URL,
      REDIS_URL: process.env["REDIS_URL"] ?? "redis://localhost:16379",
      JWT_SECRET: "test-runprod-secret-32-chars-min!!",
      PORT: "0",
    },
    envSchema: noAppEnvSchema,
    autoListen: false,
    migrations: false,
    seeds,
  });
}

async function bootAndTrack(seeds: readonly ProdSeedEntry[]): Promise<ProdAppHandle> {
  const handle = await boot(seeds);
  handles.push(handle);
  return handle;
}

async function markerIds(): Promise<string[]> {
  const sql = new Bun.SQL(TEST_DB_URL, { max: 1 });
  try {
    const rows = await sql<Array<{ id: string }>>`
      SELECT id FROM kumiko_es_operations WHERE operation_type = 'boot-seed' ORDER BY id`;
    return rows.map((row) => row.id);
  } catch {
    // The table does not exist before the first keyed seed asked for it.
    return [];
  } finally {
    await sql.close();
  }
}

beforeAll(async () => {
  if (!ADMIN_URL) throw new Error("TEST_DATABASE_URL must be set");
  const adminClient = new Bun.SQL(ADMIN_URL.replace(/\/[^/]+$/, "/postgres"));
  try {
    await adminClient.unsafe(`CREATE DATABASE "${TEST_DB}"`);
  } finally {
    await adminClient.close();
  }
  const { db, close } = createDbConnection({ url: TEST_DB_URL, rowLevelSecurity: "off" });
  try {
    await createEventsTable(db);
    await createArchivedStreamsTable(db);
    await createProjectionStateTable(db);
    await createEventConsumerStateTable(db);
  } finally {
    await close();
  }
});

beforeEach(async () => {
  const sql = new Bun.SQL(TEST_DB_URL, { max: 1 });
  try {
    await sql`DELETE FROM kumiko_es_operations WHERE operation_type = 'boot-seed'`;
  } catch {
    // Table not created yet: nothing to clear.
  } finally {
    await sql.close();
  }
});

afterEach(async () => {
  await Promise.all(handles.splice(0).map((handle) => handle.stop()));
});

afterAll(async () => {
  const adminClient = new Bun.SQL(ADMIN_URL.replace(/\/[^/]+$/, "/postgres"));
  try {
    await adminClient.unsafe(`DROP DATABASE IF EXISTS "${TEST_DB}" WITH (FORCE)`);
  } finally {
    await adminClient.close();
  }
});

describe("runProdApp keyed seeds", () => {
  test("a seed that reports done is not called on the second boot", async () => {
    let calls = 0;
    const seeds: ProdSeedEntry[] = [
      {
        key: "backfill-once",
        run: async () => {
          calls++;
          return "done";
        },
      },
    ];

    await (await boot(seeds)).stop();
    expect(calls).toBe(1);
    expect(await markerIds()).toEqual(["boot-seed:backfill-once"]);

    await bootAndTrack(seeds);
    expect(calls).toBe(1);
  });

  test("retry leaves no marker and runs again on the next boot", async () => {
    let calls = 0;
    const seeds: ProdSeedEntry[] = [
      {
        key: "needs-retry",
        run: async () => {
          calls++;
          return calls < 2 ? "retry" : "done";
        },
      },
    ];

    await (await boot(seeds)).stop();
    expect(calls).toBe(1);
    expect(await markerIds()).toEqual([]);

    await (await boot(seeds)).stop();
    expect(calls).toBe(2);
    expect(await markerIds()).toEqual(["boot-seed:needs-retry"]);
  });

  test("a throwing seed fails the boot, leaves no marker and runs again on the next boot", async () => {
    let calls = 0;
    const seeds: ProdSeedEntry[] = [
      {
        key: "throws-once",
        run: async () => {
          calls++;
          if (calls === 1) throw new Error("seed exploded");
          return "done";
        },
      },
    ];

    await expect(boot(seeds)).rejects.toThrow(/seed exploded/);
    expect(await markerIds()).toEqual([]);

    await bootAndTrack(seeds);
    expect(calls).toBe(2);
    expect(await markerIds()).toEqual(["boot-seed:throws-once"]);
  });

  test("two parallel boots run a keyed seed once", async () => {
    let calls = 0;
    const seeds: ProdSeedEntry[] = [
      {
        key: "parallel-once",
        run: async () => {
          calls++;
          await Bun.sleep(100);
          return "done";
        },
      },
    ];

    const [first, second] = await Promise.all([boot(seeds), boot(seeds)]);
    handles.push(first, second);
    expect(calls).toBe(1);
    expect(await markerIds()).toEqual(["boot-seed:parallel-once"]);
  });

  test("a duplicate key fails the boot before any seed runs", async () => {
    let calls = 0;
    const run = async () => {
      calls++;
      return "done" as const;
    };
    await expect(
      boot([
        { key: "same", run },
        { key: "same", run },
      ]),
    ).rejects.toThrow(/key "same" is used by more than one seed/);
    expect(calls).toBe(0);
  });

  test("a plain seed function still runs on every boot", async () => {
    let calls = 0;
    const plain: ProdSeedFn = async () => {
      calls++;
    };

    await (await boot([plain])).stop();
    await bootAndTrack([plain]);
    expect(calls).toBe(2);
  });
});
