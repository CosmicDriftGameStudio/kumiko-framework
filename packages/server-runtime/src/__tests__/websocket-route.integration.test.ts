// r.webSocketRoute over a real Bun.serve socket: upgrade guards, connect-time rejection, the live
// message path and revalidation. anonymousAccess is wired on purpose: without it a route mounted
// behind the wrong guard would 401 on a missing token too, masking the bug the "no session" case
// exists to catch.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  AUTH_COOKIE_BASE,
  type KumikoWebSocketData,
  type SessionChecker,
  WEBSOCKET_PENDING_BUFFER_LIMIT_BYTES,
} from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  freeLoopbackPort,
  outcomeOf,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { buildBunServeOptions } from "../bun-serve-options.ts";

const APP_ORIGIN = "https://app.example";
const EVIL_ORIGIN = "https://evil.example";
const MAX_MESSAGE_BYTES = 1024;
const FRAME_BYTES = 64 * 1024;
const { user } = TestUsers;

type RouteState = {
  readonly release: PromiseWithResolvers<void>;
  readonly openFinished: PromiseWithResolvers<void>;
  readonly closed: PromiseWithResolvers<void>;
  /** First letter of every message whose handler ran. */
  readonly started: string[];
  signalAfterClose?: AbortSignal;
  connects: number;
  refusesConnect: boolean;
};
const freshRouteState = (): RouteState => ({
  release: Promise.withResolvers<void>(),
  openFinished: Promise.withResolvers<void>(),
  closed: Promise.withResolvers<void>(),
  started: [],
  connects: 0,
  refusesConnect: true,
});

// Ordering and slot release are driven by these signals instead of timers.
let state = freshRouteState();
beforeEach(() => {
  state = freshRouteState();
});

const wsFeature = defineFeature("ws-test", (r) => {
  r.webSocketRoute({
    path: "/api/ws/echo",
    maxMessageBytes: MAX_MESSAGE_BYTES,
    connect: (_c, session) => ({
      onOpen: (connection) => connection.send(JSON.stringify({ userId: session.user.id })),
      onMessage: (data, connection) => connection.send(data),
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/slow-open",
    maxMessageBytes: FRAME_BYTES,
    connect: () => ({
      onOpen: async () => {
        await state.release.promise;
        state.openFinished.resolve();
      },
      onMessage: (data, connection) => {
        state.started.push(String(data).slice(0, 1));
        connection.send(data);
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/slow-message",
    maxMessageBytes: FRAME_BYTES,
    connect: () => ({
      onMessage: async (data, connection) => {
        state.started.push(String(data).slice(0, 1));
        if (data !== "fast") await state.release.promise;
        connection.send(data);
      },
      onClose: (_code, _reason, connection) => {
        state.signalAfterClose = connection.signal;
        state.closed.resolve();
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/limited",
    maxConnectionsPerUser: 2,
    connect: () => {
      state.connects += 1;
      return { onClose: () => state.closed.resolve() };
    },
  });
  r.webSocketRoute({
    path: "/api/ws/gated",
    maxConnectionsPerUser: 1,
    connect: () => (state.refusesConnect ? new Response(null, { status: 409 }) : {}),
  });
  r.webSocketRoute({
    path: "/api/ws/explosive",
    connect: () => ({
      onMessage: () => {
        throw new Error("handler failure");
      },
    }),
  });
});

const upgradeHeaders = (headers: Record<string, string>) => ({
  Connection: "Upgrade",
  Upgrade: "websocket",
  "Sec-WebSocket-Version": "13",
  "Sec-WebSocket-Key": Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64"),
  ...headers,
});

// Bun's WebSocket accepts request headers (needed for Cookie/Origin), which lib.dom's typing omits.
const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

// Listeners attach at construction so a message sent during the upgrade
// (onOpen) is never lost between "open" and the test's first await.
function connectSocket(url: string, headers: Record<string, string>) {
  const socket = new BunWebSocket(url, { headers });
  socket.binaryType = "arraybuffer";
  const inbox: unknown[] = [];
  const waiters: ((value: unknown) => void)[] = [];
  socket.addEventListener("message", ({ data }) => {
    const waiter = waiters.shift();
    if (waiter) waiter(data);
    else inbox.push(data);
  });
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error(`WebSocket to ${url} failed`)));
  });
  const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener("close", resolve));
  return {
    opened,
    closed,
    next: () =>
      inbox.length > 0
        ? Promise.resolve(inbox.shift())
        : new Promise((resolve) => waiters.push(resolve)),
    send: (data: string | Uint8Array<ArrayBuffer>) => socket.send(data),
    close: async () => {
      socket.close();
      await closed;
    },
  };
}
type ClientSocket = ReturnType<typeof connectSocket>;
type Session = { readonly sid?: string; readonly origin?: string };

/** The feature behind a real server for the enclosing describe block. */
function serveForSuite(
  authConfig: Partial<NonNullable<TestStackOptions["authConfig"]>> = {},
  heartbeat: { heartbeatIntervalMs?: number } = {},
) {
  const stack = setupTestStackForSuite(() => ({
    features: [wsFeature],
    anonymousAccess: { defaultTenantId: user.tenantId },
    authConfig: { membershipQuery: "tenant:query:memberships", ...authConfig },
  }));
  let server: Bun.Server<KumikoWebSocketData>;
  let received = 0;
  const receivedWaiters: { readonly count: number; readonly resolve: () => void }[] = [];

  beforeAll(async () => {
    const options = buildBunServeOptions(
      await freeLoopbackPort(),
      (req, socketAddress) => stack.app.fetch(req, socketAddress),
      undefined,
      { upgradeFetch: (req, serveEnv) => stack.app.fetch(req, serveEnv), ...heartbeat },
    );
    server = Bun.serve<KumikoWebSocketData>({
      ...options,
      websocket: {
        ...options.websocket,
        message: (ws, message) => {
          options.websocket.message?.(ws, message);
          received += 1;
          for (const waiter of receivedWaiters) if (received >= waiter.count) waiter.resolve();
        },
      },
    });
  });
  afterAll(() => server.stop(true));

  const origin = () => `http://localhost:${server.port}`;
  /** Valid session cookie plus Origin, by default the server's own. */
  const sessionHeaders = async ({ sid, origin: Origin = origin() }: Session = {}) => ({
    Cookie: `${AUTH_COOKIE_BASE}=${await stack.jwt.sign({ ...user, ...(sid && { sid }) })}`,
    Origin,
  });
  const connect = async (path: string, session?: Session) =>
    connectSocket(`ws://localhost:${server.port}${path}`, await sessionHeaders(session));
  const open = async (path: string, session?: Session) => {
    const socket = await connect(path, session);
    await socket.opened;
    return socket;
  };
  return {
    stack,
    origin,
    sessionHeaders,
    connect,
    open,
    /** The echo route greets on open. */
    openEcho: async (session?: Session) => {
      const socket = await open("/api/ws/echo", session);
      expect(JSON.parse(String(await socket.next()))).toEqual({ userId: user.id });
      return socket;
    },
    upgrade: (path: string, headers: Record<string, string>) =>
      fetch(`${origin()}${path}`, { headers: upgradeHeaders(headers) }),
    /** Call before sending: resolves once the server's message callback ran `count` more times. */
    nextMessages: (count: number) =>
      new Promise<void>((resolve) => receivedWaiters.push({ count: received + count, resolve })),
  };
}

const TAGS = ["a", "b", "c"];

async function nextTags(socket: ClientSocket) {
  const tags: string[] = [];
  for (const _ of TAGS) tags.push(String(await socket.next()).slice(0, 1));
  return tags;
}

function sendPastBufferLimit(socket: ClientSocket) {
  const frameCount = WEBSOCKET_PENDING_BUFFER_LIMIT_BYTES / FRAME_BYTES + 1;
  for (let count = 0; count < frameCount; count += 1) socket.send("x".repeat(FRAME_BYTES));
}

const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("r.webSocketRoute with same-host origin and no allowlist", () => {
  const server = serveForSuite();
  type Headers = Awaited<ReturnType<typeof server.sessionHeaders>>;

  test.each([
    ["without a session", ({ Origin }: Headers) => ({ Origin }), "401 unauthenticated"],
    [
      "from a foreign Origin",
      ({ Cookie }: Headers) => ({ Cookie, Origin: EVIL_ORIGIN }),
      "403 origin_not_allowed",
    ],
    ["without an Origin", ({ Cookie }: Headers) => ({ Cookie }), "403 origin_not_allowed"],
  ])("an upgrade %s is refused", async (_case, pick, outcome) => {
    const headers: Record<string, string> = pick(await server.sessionHeaders());
    expect(await outcomeOf(await server.upgrade("/api/ws/echo", headers))).toBe(outcome);
  });

  test("a plain GET without upgrade headers answers 426", async () => {
    const headers = await server.sessionHeaders();
    const res = await fetch(`${server.origin()}/api/ws/echo`, { headers });
    expect(await outcomeOf(res)).toBe("426 websocket_upgrade_required");
  });

  test("an upgrade on a server without the upgrade wiring answers 501", async () => {
    const url = new URL("/api/ws/echo", server.origin());
    const headers = upgradeHeaders({ ...(await server.sessionHeaders()), Host: url.host });
    const res = await server.stack.app.request(url.href, { headers });
    expect(await outcomeOf(res)).toBe("501 websocket_upgrade_not_wired");
  });

  test("echoes text and binary messages unchanged", async () => {
    const socket = await server.openEcho();
    socket.send("hello ä");
    expect(await socket.next()).toBe("hello ä");

    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    socket.send(bytes);
    expect(await socket.next()).toEqual(bytes.buffer);
    await socket.close();
  });

  test("async handlers answer in arrival order even when an earlier one is slower", async () => {
    const socket = await server.open("/api/ws/slow-message");
    const bothReceived = server.nextMessages(2);
    socket.send("slow");
    socket.send("fast");
    // Both frames reached the server; unserialized handlers would now answer "fast" first.
    await bothReceived;
    state.release.resolve();
    expect([await socket.next(), await socket.next()]).toEqual(["slow", "fast"]);
    await socket.close();
  });

  test("closing while onMessage hangs aborts the signal; queued messages never start", async () => {
    const socket = await server.open("/api/ws/slow-message");
    const bothReceived = server.nextMessages(2);
    socket.send("hangs");
    socket.send("queued");
    await bothReceived;
    await socket.close();
    await state.closed.promise;
    expect(state.signalAfterClose?.aborted).toBe(true);
    expect(state.started).toEqual(["h"]);
  });

  test.each([
    ["/api/ws/slow-open", []],
    ["/api/ws/slow-message", ["a"]],
  ])("frames queued behind %s arrive in order once it finishes", async (path, startedBefore) => {
    const socket = await server.open(path);
    const allReceived = server.nextMessages(TAGS.length);
    for (const tag of TAGS) socket.send(tag.repeat(FRAME_BYTES));
    await allReceived;
    expect(state.started).toEqual(startedBefore);
    state.release.resolve();
    expect(await nextTags(socket)).toEqual(TAGS);
    expect(state.started).toEqual(TAGS);
    await socket.close();
  });

  test("frames over the limit behind a slow onOpen close with 1013, none starts", async () => {
    const socket = await server.open("/api/ws/slow-open");
    sendPastBufferLimit(socket);
    expect((await socket.closed).code).toBe(1013);
    state.release.resolve();
    await state.openFinished.promise;
    await nextTick();
    expect(state.started).toEqual([]);
  });

  test("frames over the limit behind a slow onMessage close with 1013, none starts", async () => {
    const socket = await server.open("/api/ws/slow-message");
    sendPastBufferLimit(socket);
    expect((await socket.closed).code).toBe(1013);
    state.release.resolve();
    await nextTick();
    expect(state.started).toEqual(["x"]);
  });

  test.each([
    ["a message above maxMessageBytes", "/api/ws/echo", "x".repeat(MAX_MESSAGE_BYTES * 2), 1009],
    ["a throwing handler", "/api/ws/explosive", "trigger", 1011],
  ])("%s closes the socket", async (_case, path, message, code) => {
    const socket = await server.open(path);
    socket.send(message);
    expect((await socket.closed).code).toBe(code);
  });

  test("the third socket of a user gets 429; closing one frees a slot", async () => {
    const first = await server.open("/api/ws/limited");
    const second = await server.open("/api/ws/limited");
    const refused = await server.upgrade("/api/ws/limited", await server.sessionHeaders());
    expect(await outcomeOf(refused)).toBe("429 websocket_connection_limit");
    // The slot is taken before connect, so a refused attempt never runs it.
    expect(state.connects).toBe(2);

    await first.close();
    // The route's onClose runs after the slot is released.
    await state.closed.promise;
    const third = await server.open("/api/ws/limited");
    await Promise.all([second.close(), third.close()]);
  });

  test("a Response from connect() refuses the upgrade and frees the only slot", async () => {
    const headers = await server.sessionHeaders();
    // A leaked slot would turn the second refusal into a 429.
    expect((await server.upgrade("/api/ws/gated", headers)).status).toBe(409);
    expect((await server.upgrade("/api/ws/gated", headers)).status).toBe(409);

    state.refusesConnect = false;
    await (await server.open("/api/ws/gated")).close();
  });
});

describe("r.webSocketRoute with allowlist, session checker and tenant lifecycle", () => {
  const live = { status: "live", roles: user.roles } as const;
  const sessions = new Map<string, () => ReturnType<SessionChecker>>();
  let tenantStatus = "active";
  const server = serveForSuite(
    {
      allowedOrigins: [APP_ORIGIN],
      sessionChecker: (sid) => sessions.get(sid)?.() ?? Promise.resolve(live),
      resolveTenantLifecycleStatus: async () => ({ status: tenantStatus }),
    },
    { heartbeatIntervalMs: 20 },
  );
  const upgradeEcho = async (session: Session) =>
    outcomeOf(await server.upgrade("/api/ws/echo", await server.sessionHeaders(session)));

  test("an allowlisted Origin opens, the server's own host is no longer enough", async () => {
    sessions.set("sid-live", async () => "live");
    await (await server.openEcho({ sid: "sid-live", origin: APP_ORIGIN })).close();
    expect(await upgradeEcho({ sid: "sid-live" })).toBe("403 origin_not_allowed");
  });

  test("a revoked session is refused at the upgrade", async () => {
    sessions.set("sid-revoked", async () => "revoked");
    expect(await upgradeEcho({ sid: "sid-revoked", origin: APP_ORIGIN })).toBe(
      "401 unauthenticated",
    );
  });

  test("a tenant in teardown is refused at the upgrade with 410, like HTTP", async () => {
    tenantStatus = "destroying";
    const outcome = await upgradeEcho({ sid: "sid-lifecycle", origin: APP_ORIGIN });
    tenantStatus = "active";
    expect(outcome).toBe("410 tenant_unavailable");
  });

  test.each<[string, () => ReturnType<SessionChecker>, number, string]>([
    ["a revoked session", async () => "revoked", 1008, "session changed"],
    [
      "changed roles",
      async () => ({ ...live, roles: [...user.roles, "ExtraRole"] }),
      1008,
      "session changed",
    ],
    ["a hanging session store", () => new Promise(() => {}), 1013, "try again later"],
  ])("%s closes an open socket", async (sid, laterCheck, code, reason) => {
    const socket = await server.openEcho({ sid, origin: APP_ORIGIN });
    sessions.set(sid, laterCheck);
    const closed = await socket.closed;
    expect({ code: closed.code, reason: closed.reason }).toEqual({ code, reason });
  });
});
