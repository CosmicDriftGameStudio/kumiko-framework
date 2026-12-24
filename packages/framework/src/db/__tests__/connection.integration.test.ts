// The options of createDbConnection as the server and the driver see them.

import { expect, test } from "bun:test";
import net from "node:net";
import { testDatabaseUrl, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createDbConnection, openUnboundedSiblingPool } from "../connection.ts";

test("ssl require fails against a server without SSL", async () => {
  await using stack = new AsyncDisposableStack();
  const handle = createDbConnection({ url: testDatabaseUrl(), maxConnections: 1, ssl: "require" });
  stack.defer(() => handle.close());

  await expect(handle.client.unsafe("SELECT 1")).rejects.toMatchObject({
    code: "ERR_POSTGRES_TLS_NOT_AVAILABLE",
  });
});

// Bun.SQL's internal sslMode: 2 = require (no certificate check), 4 = verify-full.
test.each([
  { ssl: true, sslMode: 4 },
  { ssl: {}, sslMode: 4 },
  { ssl: { rejectUnauthorized: false }, sslMode: 2 },
  { ssl: "require" as const, sslMode: 2 },
])("only an explicit choice switches the certificate check off: %j", async ({ ssl, sslMode }) => {
  const handle = createDbConnection({ url: testDatabaseUrl(), ssl });
  try {
    expect(Reflect.get(handle.client.options, "sslMode")).toBe(sslMode);
  } finally {
    await handle.close();
  }
});

type Client = { unsafe: (sql: string) => PromiseLike<readonly unknown[]> };
const timeoutsOf = async (client: Client) => {
  const [row] = await client.unsafe(
    `SELECT current_setting('statement_timeout') AS statement,
            current_setting('idle_in_transaction_session_timeout') AS idle,
            current_setting('lock_timeout') AS lock`,
  );
  return row;
};

test("timeouts reach the server, the unbounded sibling lifts only the statement's", async () => {
  await using stack = new AsyncDisposableStack();
  const handle = createDbConnection({
    url: testDatabaseUrl(),
    maxConnections: 1,
    statementTimeoutMs: 12_345,
    idleInTransactionSessionTimeoutMs: 23_456,
    lockTimeoutMs: 3_456,
  });
  stack.defer(() => handle.close());
  expect(await timeoutsOf(handle.client)).toEqual({
    statement: "12345ms",
    idle: "23456ms",
    lock: "3456ms",
  });

  const sibling = openUnboundedSiblingPool(handle.db);
  if (!sibling) throw new Error("no sibling pool");
  stack.defer(() => sibling.close(1));
  expect(await timeoutsOf(sibling.client)).toMatchObject({ statement: "0", lock: "3456ms" });
});

/** Forwards to `target` until `goSilent`; from then on it swallows every byte and stays open. */
async function silencedProxy(target: URL) {
  let isSilent = false;
  let swallowedBytes = 0;
  const sockets: net.Socket[] = [];
  const forward = (from: net.Socket, to: net.Socket) => {
    sockets.push(from);
    from.on("error", () => {});
    from.on("data", (chunk: Buffer) => {
      if (isSilent) swallowedBytes += chunk.length;
      else to.write(chunk);
    });
  };
  const server = net.createServer((downstream) => {
    const upstream = net.connect(Number(target.port), target.hostname);
    forward(downstream, upstream);
    forward(upstream, downstream);
  });
  const listening = Promise.withResolvers<void>();
  server.once("error", listening.reject);
  server.listen(0, "127.0.0.1", listening.resolve);
  await listening.promise;
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("proxy has no TCP port");
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(address.port);
  return {
    url: url.toString(),
    swallowedBytes: () => swallowedBytes,
    goSilent: () => {
      isSilent = true;
    },
    destroy: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

// Without a bound, end() waits forever for a query whose database is gone, and the process never
// shuts down.
test("close() ends in time while queries hang on a dead connection", async () => {
  await using stack = new AsyncDisposableStack();
  const proxy = await silencedProxy(new URL(testDatabaseUrl()));
  stack.defer(() => proxy.destroy());
  const handle = createDbConnection({ url: proxy.url, maxConnections: 1, closeTimeoutSeconds: 1 });
  // Connected first, so that only close() can be what ends the wait.
  await handle.client.unsafe("select 1");

  const query = () => handle.client.unsafe("select 1").catch(() => undefined);
  const inFlight = [query()];
  proxy.goSilent();
  inFlight.push(query());
  await waitFor(() => proxy.swallowedBytes() > 0);

  const start = Date.now();
  await handle.close();
  expect(Date.now() - start).toBeLessThan(3000);
  await Promise.all(inFlight);
});
