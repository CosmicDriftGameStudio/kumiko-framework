// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Real sockets, no mocks: a Bun.serve WebSocket server (TLS with an in-memory certificate for
// a name that never resolves) and the loopback tunnel in between. `.test` hostnames never
// resolve, so a passing connection proves the client did no DNS of its own.

import { afterEach, describe, expect, test } from "bun:test";
import { BlockedHostError } from "@cosmicdrift/kumiko-framework/http";
import {
  useLoopbackEndpointOptIn,
  withAllowedPrivateEndpoints,
  withLoopbackOptIn,
} from "../../testing.ts";
import {
  openEndpointWebSocket,
  openPinnedWebSocket,
  startPinnedTunnel,
} from "../endpoint-websocket.ts";
import { createSelfSignedCert } from "./self-signed-cert.ts";

const HOSTNAME = "stt.example.test";
const PINNED = { address: "127.0.0.1", family: 4 } as const;

type SeenUpgrade = { host: string | null; authorization: string | null };

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function startWebSocketServer(options: { tls?: { cert: string; key: string } } = {}) {
  const upgrades: SeenUpgrade[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    ...(options.tls && { tls: options.tls }),
    fetch(request, bunServer) {
      upgrades.push({
        host: request.headers.get("host"),
        authorization: request.headers.get("authorization"),
      });
      return bunServer.upgrade(request)
        ? undefined
        : new Response("upgrade required", { status: 426 });
    },
    websocket: {
      open(socket) {
        socket.send("hello");
      },
      message() {},
    },
  });
  cleanups.push(() => server.stop(true));
  return { port: server.port ?? 0, upgrades };
}

function firstMessage(socket: WebSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true });
  });
}

// Sends raw bytes to the tunnel and returns everything it answers until it closes the socket.
async function rawExchange(port: number, request: string): Promise<string> {
  let received = "";
  const closed = Promise.withResolvers<void>();
  const socket = await Bun.connect<undefined>({
    hostname: "127.0.0.1",
    port,
    socket: {
      open(open) {
        open.write(request);
      },
      data(_socket, chunk) {
        received += chunk.toString("latin1");
      },
      close: () => closed.resolve(),
      error: () => closed.resolve(),
    },
  });
  cleanups.push(() => socket.end());
  await Promise.race([closed.promise, Bun.sleep(1_000)]);
  return received;
}

const connectRequest = (target: string, authorization?: string): string =>
  `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${
    authorization ? `Proxy-Authorization: ${authorization}\r\n` : ""
  }\r\n`;

useLoopbackEndpointOptIn();

describe("pinned websocket through the tunnel", () => {
  test("connects to a hostname that does not resolve, verifies the certificate against it, and sends the headers upstream only", async () => {
    const tls = createSelfSignedCert(HOSTNAME);
    const { port, upgrades } = startWebSocketServer({ tls });

    const socket = await openPinnedWebSocket(
      new URL(`wss://${HOSTNAME}:${port}/v1/realtime`),
      PINNED,
      { headers: { Authorization: "Bearer test-key" } },
      tls.cert,
    );
    cleanups.push(() => socket.close());

    expect(await firstMessage(socket)).toBe("hello");
    expect(upgrades).toEqual([{ host: `${HOSTNAME}:${port}`, authorization: "Bearer test-key" }]);
  });

  test("refuses a certificate that belongs to another hostname", async () => {
    const tls = createSelfSignedCert("other.example.test");
    const { port } = startWebSocketServer({ tls });

    await expect(
      openPinnedWebSocket(
        new URL(`wss://${HOSTNAME}:${port}/x`),
        PINNED,
        { headers: {} },
        tls.cert,
      ),
    ).rejects.toThrow("websocket:");
  });

  test("refuses a certificate the system does not trust", async () => {
    const tls = createSelfSignedCert(HOSTNAME);
    const { port } = startWebSocketServer({ tls });

    await expect(
      openPinnedWebSocket(new URL(`wss://${HOSTNAME}:${port}/x`), PINNED, { headers: {} }),
    ).rejects.toThrow("websocket:");
  });

  test("an aborted signal releases the tunnel instead of connecting", async () => {
    const tls = createSelfSignedCert(HOSTNAME);
    const { port, upgrades } = startWebSocketServer({ tls });

    await expect(
      openPinnedWebSocket(
        new URL(`wss://${HOSTNAME}:${port}/x`),
        PINNED,
        { headers: {}, signal: AbortSignal.abort() },
        tls.cert,
      ),
    ).rejects.toThrow("aborted");
    expect(upgrades).toEqual([]);
  });

  test("an abort while the handshake is pending rejects and closes the connection", async () => {
    const stalled = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Promise<Response>(() => {}),
    });
    cleanups.push(() => stalled.stop(true));
    const controller = new AbortController();
    const opening = openPinnedWebSocket(new URL(`ws://${HOSTNAME}:${stalled.port}/x`), PINNED, {
      headers: {},
      signal: controller.signal,
    });
    controller.abort();
    await expect(opening).rejects.toThrow("aborted");
  });
});

describe("tunnel hardening", () => {
  const target = `${HOSTNAME}:443`;

  test("rejects a CONNECT without the session token", async () => {
    const { port } = startWebSocketServer();
    const tunnel = startPinnedTunnel({ expectedTarget: target, address: "127.0.0.1", port });
    cleanups.push(tunnel.dispose);

    expect(await rawExchange(tunnel.port, connectRequest(target))).toStartWith("HTTP/1.1 403");
  });

  test("rejects a CONNECT with the wrong token", async () => {
    const { port } = startWebSocketServer();
    const tunnel = startPinnedTunnel({ expectedTarget: target, address: "127.0.0.1", port });
    cleanups.push(tunnel.dispose);

    const response = await rawExchange(tunnel.port, connectRequest(target, "Bearer nope"));
    expect(response).toStartWith("HTTP/1.1 403");
  });

  test("rejects a CONNECT to a target other than the expected one, even with the token", async () => {
    const { port } = startWebSocketServer();
    const tunnel = startPinnedTunnel({ expectedTarget: target, address: "127.0.0.1", port });
    cleanups.push(tunnel.dispose);

    const response = await rawExchange(
      tunnel.port,
      connectRequest("evil.example.test:443", `Bearer ${tunnel.token}`),
    );
    expect(response).toStartWith("HTTP/1.1 403");
  });

  test("accepts the expected CONNECT and refuses a second connection", async () => {
    const { port } = startWebSocketServer();
    const tunnel = startPinnedTunnel({ expectedTarget: target, address: "127.0.0.1", port });
    cleanups.push(tunnel.dispose);

    const first = await Bun.connect<undefined>({
      hostname: "127.0.0.1",
      port: tunnel.port,
      socket: {
        data() {},
        open: (open) => {
          open.write(connectRequest(target, `Bearer ${tunnel.token}`));
        },
      },
    });
    cleanups.push(() => first.end());

    // The OS refuses a late second connect; one that lands before the listener is stopped is
    // accepted and ended by the tunnel. Either way it never gets a tunnel.
    const secondReplies: string[] = [];
    const secondEnded = new Promise<void>((resolve) => {
      Bun.connect<undefined>({
        hostname: "127.0.0.1",
        port: tunnel.port,
        socket: {
          data: (_socket, chunk) => void secondReplies.push(chunk.toString("latin1")),
          open: (open) => {
            open.write(connectRequest(target, `Bearer ${tunnel.token}`));
          },
          close: () => resolve(),
          connectError: () => resolve(),
        },
      }).catch(() => resolve());
    });
    await secondEnded;
    expect(secondReplies.join("")).not.toContain("200");
  });

  test("dispose stops the listener", async () => {
    const tunnel = startPinnedTunnel({ expectedTarget: target, address: "127.0.0.1", port: 1 });
    tunnel.dispose();

    await expect(
      Bun.connect<undefined>({ hostname: "127.0.0.1", port: tunnel.port, socket: { data() {} } }),
    ).rejects.toThrow();
  });
});

describe("openEndpointWebSocket scope rule", () => {
  test("a loopback endpoint connects directly and carries the headers", async () => {
    const { port, upgrades } = startWebSocketServer();

    const socket = await openEndpointWebSocket(`ws://127.0.0.1:${port}/v1/realtime`, {
      headers: { Authorization: "Bearer local" },
    });
    cleanups.push(() => socket.close());

    expect(await firstMessage(socket)).toBe("hello");
    expect(upgrades).toEqual([{ host: `127.0.0.1:${port}`, authorization: "Bearer local" }]);
  });

  test("an aborted signal never opens a loopback socket", async () => {
    const { port, upgrades } = startWebSocketServer();

    await expect(
      openEndpointWebSocket(`ws://127.0.0.1:${port}/x`, {
        headers: {},
        signal: AbortSignal.abort(),
      }),
    ).rejects.toThrow("aborted");
    expect(upgrades).toEqual([]);
  });

  test("plain ws to a non-loopback host is refused before any lookup", async () => {
    await expect(openEndpointWebSocket(`ws://${HOSTNAME}/x`, { headers: {} })).rejects.toThrow(
      "must use wss",
    );
  });

  test("a non-websocket scheme is refused", async () => {
    await expect(openEndpointWebSocket("https://example.test/x", { headers: {} })).rejects.toThrow(
      "unsupported scheme",
    );
  });

  test("embedded credentials are refused", async () => {
    await expect(
      openEndpointWebSocket("wss://user:secret@example.test/x", { headers: {} }),
    ).rejects.toThrow("credentials");
  });

  test("a private address is blocked", async () => {
    await expect(openEndpointWebSocket("wss://10.0.0.5/x", { headers: {} })).rejects.toBeInstanceOf(
      BlockedHostError,
    );
  });
});

describe("an origin the operator allowed, without the loopback opt-in", () => {
  test("connects directly over ws:, and another port is refused", async () => {
    const { port, upgrades } = startWebSocketServer();
    const restoreLoopback = withLoopbackOptIn(undefined);
    const restoreAllowed = withAllowedPrivateEndpoints(`http://127.0.0.1:${port}`);
    try {
      const socket = await openEndpointWebSocket(`ws://127.0.0.1:${port}/v1/realtime`, {
        headers: { Authorization: "Bearer test-key" },
      });
      cleanups.push(() => socket.close());
      expect(await firstMessage(socket)).toBe("hello");
      expect(upgrades).toHaveLength(1);

      await expect(
        openEndpointWebSocket(`ws://127.0.0.1:${port + 1}/v1/realtime`, { headers: {} }),
      ).rejects.toThrow("must use wss");
    } finally {
      restoreAllowed();
      restoreLoopback();
    }
  });
});
