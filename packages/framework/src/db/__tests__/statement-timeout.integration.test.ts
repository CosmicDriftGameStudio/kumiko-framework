import { afterAll, describe, expect, test } from "bun:test";
import { testDatabaseUrl } from "@cosmicdrift/kumiko-testing/helpers";
import { createRegistry } from "../../engine/registry.ts";
import {
  createDbConnection,
  DEFAULT_SERVER_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  DEFAULT_SERVER_STATEMENT_TIMEOUT_MS,
  openUnboundedSiblingPool,
  serverTimeoutOptionsFromEnv,
} from "../connection.ts";
import { type Migration, runMigrations } from "../migrate-runner.ts";
import { withSessionAdvisoryLock } from "../queries/session-advisory-lock.ts";
import { rowLevelSecurityModeOf } from "../row-level-security-connection.ts";
import { outsideRowLevelSecurityScope } from "../row-level-security-scope.ts";
import { withoutStatementTimeout } from "../statement-timeout.ts";
import { bindAppProjectionRegistry } from "../tenant-db-runner-binding.ts";

const STATEMENT_TIMEOUT_MS = 150;
const SLEEP_PAST_TIMEOUT_SECONDS = 0.6;
const POSTGRES_QUERY_CANCELED = "57014";

const connect = (maxConnections: number) =>
  createDbConnection({
    url: testDatabaseUrl(),
    maxConnections,
    statementTimeoutMs: STATEMENT_TIMEOUT_MS,
  });
const handle = connect(2);
const { db, client } = handle;
afterAll(() => handle.close());

const SHOW_TIMEOUT = "SHOW statement_timeout";
const CAPPED = [{ statement_timeout: `${STATEMENT_TIMEOUT_MS}ms` }];
const UNCAPPED = [{ statement_timeout: "0" }];
const SLEEP = `SELECT pg_sleep(${SLEEP_PAST_TIMEOUT_SECONDS})`;

describe("server statement_timeout", () => {
  test("a statement running past the configured timeout is canceled by Postgres", async () => {
    await expect(client.unsafe(SLEEP)).rejects.toMatchObject({ errno: POSTGRES_QUERY_CANCELED });
  });

  test("withoutStatementTimeout lets it finish and restores the timeout", async () => {
    await withoutStatementTimeout(db, async (unbounded) => {
      await unbounded.unsafe(SLEEP);
      expect(await unbounded.unsafe(SHOW_TIMEOUT)).toEqual(UNCAPPED);
    });
    expect(await client.unsafe(SHOW_TIMEOUT)).toEqual(CAPPED);
  });

  test("an advisory-lock waiter outlasts the timeout and the pool keeps its timeout", async () => {
    const lockKey = 748_201_933;
    const holdLockPastTimeout = () =>
      withSessionAdvisoryLock(db, lockKey, () => Bun.sleep(SLEEP_PAST_TIMEOUT_SECONDS * 1000));

    await Promise.all([holdLockPastTimeout(), holdLockPastTimeout()]);

    expect(await client.unsafe(SHOW_TIMEOUT)).toEqual(CAPPED);
  });

  test("a failing lock call still restores the timeout of its connection", async () => {
    const single = connect(1);
    try {
      const invalidBigintKey = 1.5;
      await expect(
        withSessionAdvisoryLock(single.db, invalidBigintKey, async () => undefined),
      ).rejects.toThrow(/pg_advisory_lock\(double precision\) does not exist/);
      expect(await single.client.unsafe(SHOW_TIMEOUT)).toEqual(CAPPED);
    } finally {
      await single.close();
    }
  });

  test("a longer migration still applies, and the pool keeps its timeout", async () => {
    const migration: Migration = {
      id: `zz_statement_timeout_${crypto.randomUUID().slice(0, 8)}`,
      checksum: "statement-timeout-test",
      statements: [`${SLEEP};`],
    };
    try {
      const result = await runMigrations(db, [migration]);
      expect(result.applied).toEqual([migration.id]);
      expect(await client.unsafe(SHOW_TIMEOUT)).toEqual(CAPPED);
    } finally {
      await client.unsafe(`DELETE FROM "_kumiko_migrations" WHERE "id" = $1`, [migration.id]);
    }
  });
});

describe("withoutStatementTimeout on a registry-bound app connection", () => {
  test("lifts the cap through the sibling pool of the original connection", async () => {
    const bound = bindAppProjectionRegistry(db, createRegistry([]));
    const sibling = openUnboundedSiblingPool(bound);
    expect(sibling).not.toBeUndefined();
    await sibling?.close(5);
    await withoutStatementTimeout(bound, async (unbounded) => {
      expect(await unbounded.unsafe(SHOW_TIMEOUT)).toEqual(UNCAPPED);
    });
  });

  test("keeps the row-level-security mode of the enforced connection", () => {
    const bound = bindAppProjectionRegistry(db, createRegistry([]));
    expect(rowLevelSecurityModeOf(db)).toBe("on");
    expect(rowLevelSecurityModeOf(bound)).toBe("on");
  });
});

describe("withoutStatementTimeout pool lifecycle", () => {
  test("closing the parent ends the unbounded pool of a run that never settles", async () => {
    const parent = connect(1);
    const marker = `abandoned_run_${crypto.randomUUID().replaceAll("-", "")}`;
    const backendsOfAbandonedRun = () =>
      client.unsafe<{ pid: number }[]>(
        "SELECT pid FROM pg_stat_activity WHERE query LIKE $1 AND pid <> pg_backend_pid()",
        [`%${marker}%`],
      );
    const queryRan = Promise.withResolvers<void>();
    const run = withoutStatementTimeout(parent.db, async (unbounded) => {
      // A session advisory lock is only released when its session ends.
      // Outside the scope the statement is not wrapped in a transaction, so its text stays visible
      // in pg_stat_activity.
      await outsideRowLevelSecurityScope(() =>
        unbounded.unsafe(`SELECT '${marker}' FROM pg_advisory_lock(hashtext('${marker}'))`),
      );
      queryRan.resolve();
      await new Promise<never>(() => {});
    });
    try {
      await Promise.race([
        queryRan.promise,
        run.then(() => {
          throw new Error("withoutStatementTimeout settled before the query ran");
        }),
      ]);
      expect(await backendsOfAbandonedRun()).toHaveLength(1);
      const [probe] = await client.unsafe<{ acquired: boolean }[]>(
        "SELECT pg_try_advisory_lock(hashtext($1::text)) AS acquired",
        [marker],
      );
      expect(probe?.acquired).toBe(false);

      await parent.close();

      // Bun.SQL's close() can return before Postgres has removed the backend from
      // pg_stat_activity; the lock wait returns once the abandoned session has ended.
      await withoutStatementTimeout(db, async (unbounded) => {
        const rows = await unbounded.unsafe(
          `SELECT pg_advisory_unlock(hashtext($1::text)) AS released
            FROM pg_advisory_lock(hashtext($1::text))`,
          [marker],
        );
        expect(rows[0]).toMatchObject({ released: true });
      });
    } finally {
      await parent.close();
    }
  });
});

describe("serverTimeoutOptionsFromEnv", () => {
  test("defaults: statements 60s, idle transactions 300s, lock_timeout off", () => {
    expect(serverTimeoutOptionsFromEnv({})).toEqual({
      statementTimeoutMs: DEFAULT_SERVER_STATEMENT_TIMEOUT_MS,
      idleInTransactionSessionTimeoutMs: DEFAULT_SERVER_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    });
    expect(DEFAULT_SERVER_STATEMENT_TIMEOUT_MS).toBe(60_000);
    expect(DEFAULT_SERVER_IDLE_IN_TRANSACTION_TIMEOUT_MS).toBe(300_000);
  });

  test("env overrides each limit and 0 switches it off", () => {
    expect(
      serverTimeoutOptionsFromEnv({
        DATABASE_STATEMENT_TIMEOUT_MS: "0",
        DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: "5000",
        DATABASE_LOCK_TIMEOUT_MS: "2000",
      }),
    ).toEqual({
      statementTimeoutMs: 0,
      idleInTransactionSessionTimeoutMs: 5000,
      lockTimeoutMs: 2000,
    });
  });
});
