// The listenClient is Bun.SQL itself. The event dispatcher relies on two properties of its LISTEN
// connection: it survives the pool's idleTimeout, and after a dropped connection it re-issues
// LISTEN and calls onlisten again (the dispatcher's listen_connected gauge hangs off that).

import { afterAll, beforeAll, expect, test } from "bun:test";
import { testDatabaseUrl, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createDbConnection, type DbConnectionHandle } from "../connection.ts";
import { executeRawQueryRead } from "../queries/raw-sql.ts";

let conn: DbConnectionHandle;
let observer: DbConnectionHandle;

beforeAll(() => {
  conn = createDbConnection({ url: testDatabaseUrl(), idleTimeoutSeconds: 1 });
  observer = createDbConnection({ url: testDatabaseUrl(), maxConnections: 1 });
});
afterAll(async () => {
  await conn.close();
  await observer.close();
});

const observe = (sql: string, ...params: unknown[]) =>
  executeRawQueryRead<{ pid: number }>(observer.db, sql, params);
const isAlive = async (pid: number) =>
  (await observe("SELECT pid FROM pg_stat_activity WHERE pid = $1", pid)).length > 0;

async function listen() {
  const channel = `bun_listen_${crypto.randomUUID().replaceAll("-", "")}`;
  const payloads: string[] = [];
  let onlistenCalls = 0;
  const subscription = await conn.listenClient.listen(
    channel,
    (payload) => payloads.push(payload),
    () => {
      onlistenCalls += 1;
    },
  );
  expect(onlistenCalls).toBe(1);
  return {
    onlistenCalls: () => onlistenCalls,
    backendPid: async () => {
      const query = `LISTEN "${channel}"`;
      const rows = await observe("SELECT pid FROM pg_stat_activity WHERE query = $1", query);
      const [row] = rows;
      if (rows.length !== 1 || !row) throw new Error(`${rows.length} LISTEN backends`);
      return row.pid;
    },
    expectDelivery: async (payload: string) => {
      await observe("SELECT pg_notify($1, $2)", channel, payload);
      await waitFor(() => expect(payloads).toEqual([payload]));
    },
    [Symbol.asyncDispose]: () => subscription.unlisten(),
  };
}

test("the LISTEN connection outlives the pool's idleTimeout", async () => {
  await using listening = await listen();
  const listenPid = await listening.backendPid();
  const [pooled] = await executeRawQueryRead<{ pid: number }>(
    conn.db,
    "SELECT pg_backend_pid() AS pid",
  );
  if (!pooled) throw new Error("pool returned no backend pid");

  // Only an idle pool connection that is gone proves the timeout is active.
  await waitFor(async () => expect(await isAlive(pooled.pid)).toBe(false), {
    delays: [500, 1000, 1000, 1000, 2000],
  });
  expect(await isAlive(listenPid)).toBe(true);
  expect(listening.onlistenCalls()).toBe(1);
  await listening.expectDelivery("after-idle-timeout");
});

test("it LISTENs again after its backend is terminated and calls onlisten again", async () => {
  await using listening = await listen();
  const firstPid = await listening.backendPid();
  await observe("SELECT pg_terminate_backend($1)", firstPid);
  await waitFor(() => expect(listening.onlistenCalls()).toBe(2), {
    delays: [250, 500, 1000, 2000, 2000],
  });
  expect(await listening.backendPid()).not.toBe(firstPid);
  await listening.expectDelivery("after-reconnect");
});
