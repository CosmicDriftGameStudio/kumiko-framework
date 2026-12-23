import { describe, expect, test } from "bun:test";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { setupTestStackForSuite, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Redis } from "ioredis";
import { runWorkerApp } from "../../run-worker-app.ts";
import { applyStandardBootSeeds } from "../shared-boot-steps.ts";
import { WAIT_FOR_DATABASE_DEADLINE_MS, waitForDatabase } from "../wait-for-database.ts";

function fakeClock() {
  let clock = 0;
  const sleeps: number[] = [];
  const logs: string[] = [];
  return {
    sleeps,
    logs,
    clock: {
      now: () => clock,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        clock += ms;
      },
      log: (line: string) => logs.push(line),
    },
  };
}

async function unusedLocalPort(): Promise<number> {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = listener;
  listener.stop(true);
  return port;
}

// CLIENT LIST on the shared Redis also lists the clients of integration files
// running in parallel, so the worker gets a db index no other test selects and
// only clients on that index are counted.
const ISOLATED_REDIS_DB = 15;

const sharedRedisUrl = process.env["REDIS_URL"] ?? "redis://localhost:16379";

describe("worker boot against an unreachable database", () => {
  test("retries until the deadline, then aborts and closes its Redis clients", async () => {
    const probe = new Redis(sharedRedisUrl);
    const countClients = async (): Promise<number> =>
      String(await probe.client("LIST"))
        .split("\n")
        .filter((line) => line.includes(` db=${ISOLATED_REDIS_DB} `)).length;
    try {
      const clientsBefore = await countClients();
      const port = await unusedLocalPort();
      const wait = fakeClock();

      const error: unknown = await runWorkerApp({
        features: [],
        migrations: false,
        envSource: {
          DATABASE_URL: `postgres://kumiko:kumiko@127.0.0.1:${port}/kumiko`,
          REDIS_URL: new URL(`/${ISOLATED_REDIS_DB}`, sharedRedisUrl).toString(),
          JWT_SECRET: "test-outage-secret-32-chars-minimum!!",
        },
        databaseWait: wait.clock,
      }).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(Error);
      expect(wait.sleeps.length).toBeGreaterThan(1);
      expect(wait.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(WAIT_FOR_DATABASE_DEADLINE_MS);
      expect(wait.logs[0]).toContain("database not reachable");
      await waitFor(async () => {
        expect(await countClients()).toBe(clientsBefore);
      });
    } finally {
      probe.disconnect();
    }
  });
});

describe("with a reachable database", () => {
  const stack = setupTestStackForSuite(() => ({ features: [createConfigFeature()] }));

  test("waitForDatabase passes straight through without logging or sleeping", async () => {
    const { clock, sleeps, logs } = fakeClock();
    await waitForDatabase(stack.db, { processName: "integration", ...clock });
    expect({ sleeps, logs }).toEqual({ sleeps: [], logs: [] });
  });

  const bootSeeds = (databaseWait: ReturnType<typeof fakeClock>["clock"], seed: () => void) =>
    applyStandardBootSeeds({
      db: stack.db,
      registry: stack.registry,
      admin: undefined,
      cipher: undefined,
      processName: "test",
      databaseWait,
      shortcutSeeds: [
        async () => {
          seed();
          return undefined;
        },
      ],
    });

  test("a transient connection error is retried with backoff until the seed runs", async () => {
    const { clock, sleeps } = fakeClock();
    let attempts = 0;
    await bootSeeds(clock, () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("failure"), { code: "ECONNREFUSED" });
    });
    expect(attempts).toBe(2);
    expect(sleeps).toEqual([1_000]);
  });

  test("a validation failure stays fatal and is not retried", async () => {
    const { clock, sleeps } = fakeClock();
    let attempts = 0;
    const seeding = bootSeeds(clock, () => {
      attempts += 1;
      throw new Error("invalid seed payload");
    });
    await expect(seeding).rejects.toThrow("invalid seed payload");
    expect(attempts).toBe(1);
    expect(sleeps).toEqual([]);
  });
});
