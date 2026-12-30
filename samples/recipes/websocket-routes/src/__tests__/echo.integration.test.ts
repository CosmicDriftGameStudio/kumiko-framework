import { afterAll, beforeAll, expect, test } from "bun:test";
import type { KumikoWebSocketData } from "@cosmicdrift/kumiko-framework/api";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { buildBunServeOptions } from "@cosmicdrift/kumiko-server-runtime/bun-serve-options";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { echoFeature } from "../feature";

const user = createTestUser({ id: 1 });
const stack = setupTestStackForSuite(() => ({ features: [echoFeature] }));

let server: Bun.Server<KumikoWebSocketData>;
beforeAll(() => {
  server = Bun.serve<KumikoWebSocketData>(
    buildBunServeOptions(
      0,
      (req, socketAddress) => stack.app.fetch(req, socketAddress),
      undefined,
      { upgradeFetch: (req, env) => stack.app.fetch(req, env) },
    ),
  );
});
afterAll(() => server.stop(true));

// Bun's WebSocket accepts request headers, which lib.dom's typing omits.
const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

async function connect() {
  const socket = new BunWebSocket(`ws://localhost:${server.port}/api/ws/echo`, {
    headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
  });
  const nextMessage = () =>
    new Promise<string>((resolve) =>
      socket.addEventListener("message", ({ data }) => resolve(String(data)), { once: true }),
    );
  const closeCode = new Promise<number>((resolve) =>
    socket.addEventListener("close", ({ code }) => resolve(code), { once: true }),
  );
  return { socket, nextMessage, closeCode, greeting: nextMessage() };
}

test("greets the signed-in user and echoes messages", async () => {
  const { socket, nextMessage, closeCode, greeting } = await connect();
  expect(await greeting).toBe(`hello ${user.id}`);

  const echo = nextMessage();
  socket.send("ping");
  expect(await echo).toBe("ping");

  socket.close();
  await closeCode;
});

// A plain request with upgrade headers shows the status a socket client never sees.
const upgradeStatus = async (headers: Record<string, string> = {}) =>
  (
    await fetch(`http://localhost:${server.port}/api/ws/echo`, {
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": btoa("0123456789abcdef"),
        ...headers,
      },
    })
  ).status;

test("refuses an upgrade without a session", async () => {
  expect(await upgradeStatus()).toBe(401);
});

test("refuses the third connection of one user", async () => {
  const open = [await connect(), await connect()];
  await Promise.all(open.map(({ greeting }) => greeting));

  expect(await upgradeStatus({ Authorization: `Bearer ${await stack.jwt.sign(user)}` })).toBe(429);

  for (const { socket } of open) socket.close();
  await Promise.all(open.map(({ closeCode }) => closeCode));
});

test("closes the socket on a message above the size limit", async () => {
  const { socket, closeCode, greeting } = await connect();
  await greeting;
  socket.send("x".repeat(16 * 1024 + 1));
  expect(await closeCode).toBe(1009);
});
