import { expect, test } from "bun:test";
import net from "node:net";
import { testDatabaseUrl, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createDbConnection } from "../../db/connection.ts";
import type { Logger } from "../../logging/types.ts";
import { observer, pipelineStage } from "./pipeline-stage.ts";

// Named here because the stack does not expose the database URL the proxy has to forward to.
const dbName = `kumiko_test_dboutage_${crypto.randomUUID().slice(0, 8)}`;
const stage = pipelineStage({ dbName });

type RecordingLogger = Logger & {
  readonly count: (fragment: string) => number;
  readonly lineIncluding: (fragment: string) => Promise<void>;
};

function recordingLogger(): RecordingLogger {
  const lines: string[] = [];
  const waiters = new Map<string, () => void>();
  const record = (line: string): void => {
    lines.push(line);
    for (const [fragment, resolve] of waiters) if (line.includes(fragment)) resolve();
  };
  const logger: RecordingLogger = {
    count: (fragment) => lines.filter((line) => line.includes(fragment)).length,
    lineIncluding: (fragment) =>
      new Promise((resolve) => {
        if (logger.count(fragment) > 0) resolve();
        else waiters.set(fragment, resolve);
      }),
    info: record,
    warn: record,
    error: record,
    debug: () => {},
    child: () => logger,
  };
  return logger;
}

// Stopping the proxy is the outage, starting one on the same port is the database coming back;
// the shared test database itself stays up for the other suites.
async function startDbProxy(target: URL, port = 0) {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((downstream) => {
    const upstream = net.connect(Number(target.port), target.hostname);
    downstream.pipe(upstream).pipe(downstream);
    for (const [socket, peer] of [
      [downstream, upstream],
      [upstream, downstream],
    ] as const) {
      sockets.add(socket);
      socket.on("error", () => peer.destroy());
      socket.on("close", () => sockets.delete(socket));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("proxy has no TCP port");
  return {
    port: address.port,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test("an outage is logged once, its end once, and delivery resumes by itself", async () => {
  const dbUrl = new URL(testDatabaseUrl().replace(/\/[^/]+$/, `/${dbName}`));
  const proxy = await startDbProxy(dbUrl);
  const url = new URL(dbUrl);
  url.hostname = "127.0.0.1";
  url.port = String(proxy.port);
  const proxied = createDbConnection({
    url: url.toString(),
    maxConnections: 1,
    closeTimeoutSeconds: 0,
  });
  const pgClient = new Bun.SQL(url.toString(), { max: 1 });

  const log = recordingLogger();
  const consumer = observer("dboutage:consumer");
  const connected = () => stage.metric("kumiko_event_dispatcher_listen_connected").at(-1)?.value;
  const dispatcher = await stage.dispatcherFor([consumer], {
    db: proxied.db,
    context: { db: proxied.db, log },
    pollIntervalMs: 50,
    pgClient,
  });

  try {
    await dispatcher.start();
    expect(connected()).toBe(1);
    await stage.appendWidget("before-outage");
    await waitFor(() => consumer.seen.includes("before-outage"));
    // Delivery is at-least-once: cutting the connection mid-commit would deliver it again.
    await dispatcher.drain();

    await proxy.stop();
    // Not a poll: every failed reconnect while the proxy is down raises the driver's backoff.
    await log.lineIncluding("idle pre-check failed");
    expect(connected()).toBe(0);

    const restarted = await startDbProxy(dbUrl, proxy.port);
    try {
      await waitFor(() => log.count("idle pre-check recovered") > 0);
      await stage.appendWidget("after-recovery");
      await waitFor(() => consumer.seen.includes("after-recovery"));
      await waitFor(() => connected() === 1, { delays: [250, 1000, 3000, 3000, 3000, 3000] });
      // Before the proxy stops for good: a poll tick after that logs a second failure.
      expect(log.count("idle pre-check failed")).toBe(1);
      expect(log.count("idle pre-check recovered")).toBe(1);
    } finally {
      await restarted.stop();
    }
    expect(consumer.seen).toEqual(["before-outage", "after-recovery"]);
  } finally {
    await dispatcher.stop();
    await pgClient.close({ timeout: 1 });
    await proxied.close();
  }
});
