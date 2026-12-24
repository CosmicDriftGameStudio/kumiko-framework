// r.webSocketRoute boot validation and the Bun websocket handler against a recording fake socket.
// The real upgrade over TCP is covered by server-runtime's websocket-route.integration.test.ts.

import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import type { SessionUser, WebSocketRouteDefinition } from "../../engine/types/index.ts";
import type { AuthSessionChecker } from "../auth-middleware.ts";
import { requestContext } from "../request-context.ts";
import { buildServer } from "../server.ts";
import {
  buildWebSocketSessionRevalidator,
  createWebSocketConnectionLimiter,
  isWebSocketUpgradeRequest,
  type KumikoServerWebSocket,
  type KumikoWebSocketData,
  kumikoWebSocketHandler,
  WEBSOCKET_HEARTBEAT_INTERVAL_MS,
  WEBSOCKET_REVALIDATION_FAILURE_LIMIT,
} from "../websocket-route.ts";
import { TEST_JWT_SECRET } from "./auth-stage.ts";

const MIB = 1024 * 1024;

const routeFeature = (name: string, ...routes: readonly Partial<WebSocketRouteDefinition>[]) =>
  defineFeature(name, (r) => {
    for (const route of routes) {
      r.webSocketRoute({ path: "/api/ws/echo", connect: () => ({}), ...route });
    }
  });

describe("r.webSocketRoute validation", () => {
  test.each<[string, Partial<WebSocketRouteDefinition>]>([
    [
      ":param segments and the highest cap",
      { path: "/api/ws/rooms/:roomId", maxMessageBytes: MIB },
    ],
    ["one connection per user", { maxConnectionsPerUser: 1 }],
    ["100 connections per user", { maxConnectionsPerUser: 100 }],
  ])("accepts %s", (_label, route) => {
    expect(() => routeFeature("ok", route)).not.toThrow();
  });

  test.each([
    ["/ws/echo", /must start with/],
    ["/api/echo", /must start with/],
    ["/api/ws/*", /must not contain "\*"/],
  ])("rejects the path %s", (path, message) => {
    expect(() => routeFeature("bad", { path })).toThrow(message);
  });

  test.each([0, MIB + 1, 1.5, Number.NaN, -1])("rejects maxMessageBytes %p", (maxMessageBytes) => {
    expect(() => routeFeature("cap", { maxMessageBytes })).toThrow(/maxMessageBytes/);
  });

  test.each([0, 101, 1.5, Number.NaN, -1])("rejects maxConnectionsPerUser %p", (cap) => {
    expect(() => routeFeature("cap", { maxConnectionsPerUser: cap })).toThrow(
      /maxConnectionsPerUser/,
    );
  });

  test("rejects the same path twice, within a feature and across two", () => {
    const shared = { path: "/api/ws/shared" };
    expect(() => routeFeature("dup", shared, shared)).toThrow(/already registered/);
    const registry = createRegistry([
      routeFeature("first", shared),
      routeFeature("second", shared),
    ]);
    expect(() => buildServer({ registry, context: {}, jwtSecret: TEST_JWT_SECRET })).toThrow(
      /declared by both feature "first" and "second"/,
    );
  });
});

test.each<[string, Record<string, string>, boolean]>([
  ["websocket", { Upgrade: "websocket" }, true],
  ["WebSocket", { Upgrade: "WebSocket" }, true],
  ["h2c", { Upgrade: "h2c" }, false],
  ["none", {}, false],
])("isWebSocketUpgradeRequest with the Upgrade header %s", (_label, headers, expected) => {
  expect(isWebSocketUpgradeRequest(new Request("http://x/", { headers }))).toBe(expected);
});

describe("buildWebSocketSessionRevalidator", () => {
  const user: SessionUser = {
    id: "user-1",
    tenantId: "tenant-1" as SessionUser["tenantId"],
    roles: ["User", "Admin"],
    sid: "sid-1",
  };
  const live = (...roles: string[]) => ({ status: "live" as const, roles });

  test.each<[string, Awaited<ReturnType<AuthSessionChecker>>, "live" | "invalid"]>([
    ["the same roles in another order", live("Admin", "User"), "live"],
    ["live without derived roles", "live", "live"],
    ["a revoked session", "revoked", "invalid"],
    ["fewer roles", live("User"), "invalid"],
    ["more roles", live("User", "Admin", "Auditor"), "invalid"],
  ])("%s", async (_label, session, expected) => {
    const check = buildWebSocketSessionRevalidator({ user, sessionChecker: async () => session });
    expect(await check?.()).toBe(expected);
  });

  test("a tenant in teardown closes, a serving tenant stays open", async () => {
    let status = "active";
    const resolveTenantLifecycleStatus = async () => ({ status });
    const check = buildWebSocketSessionRevalidator({ user, resolveTenantLifecycleStatus });
    expect(await check?.()).toBe("live");
    status = "destroying";
    expect(await check?.()).toBe("invalid");
  });

  test("live before exp, expired at and after exp without touching the store", async () => {
    const calls: string[] = [];
    const sessionChecker: AuthSessionChecker = async () => {
      calls.push("checked");
      return "live";
    };
    const checkAt = (ms: number) =>
      buildWebSocketSessionRevalidator({
        user,
        sessionChecker,
        tokenExpiresAtSec: 1_000,
        nowMs: () => ms,
      })?.();
    expect(await checkAt(999_999)).toBe("live");
    expect(await checkAt(1_000_000)).toBe("expired");
    expect(await checkAt(2_000_000)).toBe("expired");
    expect(calls).toEqual(["checked"]);
  });

  test("is built for an expiry alone, but not when there is nothing to check", () => {
    expect(buildWebSocketSessionRevalidator({ user, tokenExpiresAtSec: 1_000 })).toBeDefined();
    expect(buildWebSocketSessionRevalidator({ user })).toBeUndefined();
  });
});

test("the connection limiter caps per key, frees a slot on release, release is idempotent", () => {
  const limiter = createWebSocketConnectionLimiter();
  const first = limiter.tryAcquire("a", 2);
  expect(first).toBeDefined();
  expect(limiter.tryAcquire("a", 2)).toBeDefined();
  expect(limiter.tryAcquire("a", 2)).toBeUndefined();
  expect(limiter.tryAcquire("b", 2)).toBeDefined();
  first?.();
  first?.();
  expect(limiter.tryAcquire("a", 2)).toBeDefined();
  expect(limiter.tryAcquire("a", 2)).toBeUndefined();
});

function fakeSocket(data: Partial<KumikoWebSocketData>) {
  const log = {
    sent: [] as (string | Uint8Array)[],
    closed: [] as [code?: number, reason?: string][],
    pings: 0,
  };
  const ws: KumikoServerWebSocket = {
    data: {
      handlers: {},
      maxMessageBytes: 1024,
      requestContextData: undefined,
      revalidateSession: undefined,
      ...data,
    },
    send: (payload) => void log.sent.push(payload),
    close: (...args) => void log.closed.push(args),
    ping: () => {
      log.pings += 1;
    },
  };
  return { ws, log };
}

// The handler wraps every callback in an async guard; a macrotask lets those settle.
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const throws = () => {
  throw new Error("boom");
};

describe("kumikoWebSocketHandler", () => {
  let errorLog: ReturnType<typeof spyOn<Console, "error">>;
  beforeEach(() => {
    errorLog = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorLog.mockRestore();
  });

  test("a message over the cap closes with 1009 and never reaches the handler", async () => {
    const received: unknown[] = [];
    const onMessage = (data: unknown) => void received.push(data);
    const { ws, log } = fakeSocket({ maxMessageBytes: 4, handlers: { onMessage } });
    kumikoWebSocketHandler.message(ws, "12345");
    kumikoWebSocketHandler.message(ws, new Uint8Array(5));
    // Six bytes in three characters: the cap counts UTF-8 bytes.
    kumikoWebSocketHandler.message(ws, "äää");
    await settle();
    expect(received).toStrictEqual([]);
    expect(log.closed).toEqual(Array(3).fill([1009, "message too big"]));
  });

  test("binary messages arrive as an exact-length Uint8Array copy", async () => {
    const pool = new Uint8Array([9, 9, 1, 2, 3, 9]);
    const messages: (string | Uint8Array)[] = [];
    const { ws } = fakeSocket({ handlers: { onMessage: (data) => void messages.push(data) } });
    kumikoWebSocketHandler.message(ws, Buffer.from(pool.buffer, 2, 3));
    await settle();
    pool.fill(0);
    expect(messages).toEqual([new Uint8Array([1, 2, 3])]);
  });

  test("a rejecting onOpen closes with 1011 instead of an unhandled rejection", async () => {
    const onOpen = () => Promise.reject(new Error("nope"));
    const { ws, log } = fakeSocket({ handlers: { onOpen } });
    kumikoWebSocketHandler.open(ws);
    await settle();
    kumikoWebSocketHandler.close(ws, 1006, "");
    expect(log.closed).toEqual([[1011, "internal error"]]);
  });

  test("a throwing onMessage closes with 1011 and onClose still runs afterwards", async () => {
    const events: string[] = [];
    const onClose = () => void events.push("close");
    const { ws, log } = fakeSocket({ handlers: { onMessage: throws, onClose } });
    kumikoWebSocketHandler.message(ws, "x");
    await settle();
    expect(log.closed).toEqual([[1011, "internal error"]]);
    kumikoWebSocketHandler.close(ws, 1006, "");
    await settle();
    expect(events).toEqual(["close"]);
  });

  test("a throwing onClose is logged, not rethrown", async () => {
    const { ws, log } = fakeSocket({ handlers: { onClose: throws } });
    kumikoWebSocketHandler.close(ws, 1000, "");
    await settle();
    expect(log.closed).toEqual([]);
    expect(errorLog).toHaveBeenCalled();
  });

  test("handlers run inside the captured request context", async () => {
    const seenRequestIds: (string | undefined)[] = [];
    const { ws } = fakeSocket({
      requestContextData: { requestId: "req-1", correlationId: "corr-1" },
      handlers: { onMessage: () => void seenRequestIds.push(requestContext.get()?.requestId) },
    });
    kumikoWebSocketHandler.message(ws, "x");
    await settle();
    expect(seenRequestIds).toStrictEqual(["req-1"]);
  });

  test("handlers run one after another in arrival order", async () => {
    const events: string[] = [];
    const firstGate = Promise.withResolvers<void>();
    const { ws } = fakeSocket({
      handlers: {
        onMessage: async (data) => {
          events.push(`start:${String(data)}`);
          if (data === "slow") await firstGate.promise;
          events.push(`end:${String(data)}`);
        },
      },
    });
    kumikoWebSocketHandler.message(ws, "slow");
    kumikoWebSocketHandler.message(ws, "fast");
    await settle();
    expect(events).toEqual(["start:slow"]);
    firstGate.resolve();
    await settle();
    expect(events).toEqual(["start:slow", "end:slow", "start:fast", "end:fast"]);
  });

  test("close runs onClose at once, aborts the signal, queued messages never start", async () => {
    const events: string[] = [];
    let heldSignal: AbortSignal | undefined;
    const { ws } = fakeSocket({
      handlers: {
        onMessage: (data, connection) => {
          events.push(`start:${String(data)}`);
          heldSignal = connection.signal;
          return new Promise<void>(() => {});
        },
        onClose: (_code, _reason, connection) =>
          void events.push(`close:aborted=${connection.signal.aborted}`),
      },
    });
    kumikoWebSocketHandler.message(ws, "hangs");
    kumikoWebSocketHandler.message(ws, "queued");
    await settle();
    expect(heldSignal?.aborted).toBe(false);
    kumikoWebSocketHandler.close(ws, 1000, "");
    await settle();
    kumikoWebSocketHandler.message(ws, "after-close");
    await settle();
    expect(events).toEqual(["start:hangs", "close:aborted=true"]);
    expect(heldSignal?.aborted).toBe(true);
  });

  test("close frees the connection slot", () => {
    const released: string[] = [];
    const { ws } = fakeSocket({ releaseConnectionSlot: () => void released.push("released") });
    kumikoWebSocketHandler.close(ws, 1000, "");
    expect(released).toEqual(["released"]);
  });

  describe("heartbeat", () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    function openWith(revalidateSession: KumikoWebSocketData["revalidateSession"]) {
      const { ws, log } = fakeSocket({ revalidateSession });
      kumikoWebSocketHandler.open(ws);
      const beat = async (times = 1) => {
        for (let count = 0; count < times; count += 1) {
          jest.advanceTimersByTime(WEBSOCKET_HEARTBEAT_INTERVAL_MS);
          await settle();
        }
      };
      return { ws, log, beat };
    }

    test("pings on the heartbeat cadence and stops on close", async () => {
      const { ws, log, beat } = openWith(undefined);
      jest.advanceTimersByTime(WEBSOCKET_HEARTBEAT_INTERVAL_MS - 1);
      expect(log.pings).toBe(0);
      jest.advanceTimersByTime(1);
      expect(log.pings).toBe(1);
      kumikoWebSocketHandler.close(ws, 1000, "bye");
      await beat(2);
      expect(log.pings).toBe(1);
    });

    test.each<["invalid" | "expired", string]>([
      ["invalid", "session changed"],
      ["expired", "session expired"],
    ])("closes with 1008 once the session is %s", async (ended, reason) => {
      let session: "live" | "invalid" | "expired" = "live";
      const { log, beat } = openWith(async () => session);
      await beat();
      expect(log.closed).toEqual([]);
      session = ended;
      await beat();
      expect(log.closed).toEqual([[1008, reason]]);
    });

    test("an unanswered check counts as failure, starts no second one, closes with 1013", async () => {
      let started = 0;
      const { log, beat } = openWith(() => {
        started += 1;
        return new Promise(() => {});
      });
      // The first beat starts the check that never settles, the later ones find it pending.
      await beat(WEBSOCKET_REVALIDATION_FAILURE_LIMIT);
      expect(log.closed).toEqual([]);
      await beat();
      expect(started).toBe(1);
      expect(log.pings).toBe(WEBSOCKET_REVALIDATION_FAILURE_LIMIT + 1);
      expect(log.closed).toEqual([[1013, "try again later"]]);
    });

    test("only consecutive check failures close the socket, a success resets the count", async () => {
      const failing = [true, true, false, true, true, true];
      const { log, beat } = openWith(async () => {
        if (failing.shift()) throw new Error("store down");
        return "live";
      });
      expect(WEBSOCKET_REVALIDATION_FAILURE_LIMIT).toBe(3);
      await beat(5);
      expect(log.closed).toEqual([]);
      await beat();
      expect(log.closed).toEqual([[1013, "try again later"]]);
    });
  });
});
