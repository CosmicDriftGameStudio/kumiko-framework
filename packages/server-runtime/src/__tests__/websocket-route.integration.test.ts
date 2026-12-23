// r.webSocketRoute over a real Bun.serve socket: upgrade guards (origin,
// session, upgrade header), connect-time rejection, and the live message
// path (text/binary echo, size cap, handler failure). anonymousAccess is wired
// on purpose (see http-route-entry.integration.test.ts): without it a route
// mounted behind the wrong guard would 401 on a missing token too, masking the
// bug the "no session" test exists to catch.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AUTH_COOKIE_BASE,
  type KumikoWebSocketData,
  WEBSOCKET_PENDING_BUFFER_LIMIT_BYTES,
} from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { buildBunServeOptions } from "../bun-serve-options.ts";

const APP_ORIGIN = "https://app.example";
const EVIL_ORIGIN = "https://evil.example";
const MAX_MESSAGE_BYTES = 1024;
const OPEN_FRAME_BYTES = 64 * 1024;
const membershipQuery = "tenant:query:memberships";

type Deferred = { readonly promise: Promise<void>; readonly resolve: () => void };

function deferred(): Deferred {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Per-test gates the routes below wait on, so ordering and slot release are
// driven by explicit signals instead of timers.
let orderedGate = deferred();
let hangingClosed = deferred();
let hangingSignal: AbortSignal | undefined;
const hangingStarted: string[] = [];
// A function read keeps TS from narrowing the module-level `let` to its last assignment.
const heldSignal = (): AbortSignal | undefined => hangingSignal;
let limitedClosed = deferred();
let limitedConnectCalls = 0;
let gatedRejects = true;
let openGate = deferred();
let openFinished = deferred();
const gatedOpenReceived: string[] = [];
let messageGate = deferred();
const slowMessageStarted: string[] = [];

const wsFeature = defineFeature("ws-test", (r) => {
  r.webSocketRoute({
    path: "/api/ws/ordered",
    connect: () => ({
      onMessage: async (data, connection) => {
        if (data === "slow") await orderedGate.promise;
        connection.send(data);
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/slow-open",
    maxMessageBytes: OPEN_FRAME_BYTES,
    connect: () => ({
      onOpen: async () => {
        await openGate.promise;
        openFinished.resolve();
      },
      onMessage: (data, connection) => {
        gatedOpenReceived.push(String(data).slice(0, 1));
        connection.send(data);
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/slow-message",
    maxMessageBytes: OPEN_FRAME_BYTES,
    connect: () => ({
      onMessage: async (data, connection) => {
        slowMessageStarted.push(String(data).slice(0, 1));
        await messageGate.promise;
        connection.send(data);
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/hanging",
    connect: () => ({
      onMessage: (data, connection) => {
        hangingStarted.push(String(data));
        hangingSignal = connection.signal;
        return new Promise<void>(() => {});
      },
      onClose: (_code, _reason, connection) => {
        hangingSignal = connection.signal;
        hangingClosed.resolve();
      },
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/limited",
    maxConnectionsPerUser: 2,
    connect: () => {
      limitedConnectCalls += 1;
      return { onClose: () => limitedClosed.resolve() };
    },
  });
  r.webSocketRoute({
    path: "/api/ws/gated",
    maxConnectionsPerUser: 1,
    connect: () => (gatedRejects ? new Response(null, { status: 409 }) : {}),
  });
  r.webSocketRoute({
    path: "/api/ws/echo",
    maxMessageBytes: MAX_MESSAGE_BYTES,
    connect: (_c, { user }) => ({
      onOpen: (connection) => connection.send(JSON.stringify({ userId: user.id })),
      onMessage: (data, connection) => connection.send(data),
    }),
  });
  r.webSocketRoute({
    path: "/api/ws/rejected",
    connect: () => new Response(null, { status: 409 }),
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

function upgradeHeaders(extra: Record<string, string>): Record<string, string> {
  return {
    Connection: "Upgrade",
    Upgrade: "websocket",
    "Sec-WebSocket-Version": "13",
    "Sec-WebSocket-Key": Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64"),
    ...extra,
  };
}

async function errorCode(res: Response): Promise<string | undefined> {
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  const { error } = body;
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}

// Bun's WebSocket accepts request headers (needed for Cookie/Origin), which lib.dom's typing omits.
const BunWebSocket = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

type ClientSocket = {
  readonly opened: Promise<void>;
  readonly closed: Promise<CloseEvent>;
  readonly next: () => Promise<unknown>;
  readonly send: (data: string | Uint8Array<ArrayBuffer>) => void;
  readonly close: () => void;
};

// Listeners attach at construction so a message sent during the upgrade
// (onOpen) is never lost between "open" and the test's first await.
function connectSocket(url: string, headers: Record<string, string>): ClientSocket {
  const ws = new BunWebSocket(url, { headers });
  ws.binaryType = "arraybuffer";
  const inbox: unknown[] = [];
  const waiters: ((value: unknown) => void)[] = [];
  ws.addEventListener("message", (event) => {
    const waiter = waiters.shift();
    if (waiter) waiter(event.data);
    else inbox.push(event.data);
  });
  return {
    opened: new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error(`WebSocket to ${url} failed`)));
    }),
    closed: new Promise<CloseEvent>((resolve) => ws.addEventListener("close", resolve)),
    next: () =>
      inbox.length > 0
        ? Promise.resolve(inbox.shift())
        : new Promise((resolve) => waiters.push(resolve)),
    send: (data) => ws.send(data),
    close: () => ws.close(),
  };
}

type Harness = {
  readonly stack: TestStack;
  readonly server: Bun.Server<KumikoWebSocketData>;
  readonly httpOrigin: string;
  readonly url: (path: string) => string;
  readonly cookie: (sid?: string) => Promise<string>;
  /** Call before sending: resolves once Bun's websocket message callback has run `count` more times. */
  readonly nextMessages: (count: number) => Promise<void>;
};

async function startHarness(
  authConfig: Parameters<typeof setupTestStack>[0]["authConfig"],
  heartbeatIntervalMs?: number,
): Promise<Harness> {
  const stack = await setupTestStack({
    features: [wsFeature],
    anonymousAccess: { defaultTenantId: TestUsers.user.tenantId },
    ...(authConfig ? { authConfig } : {}),
  });
  const options = buildBunServeOptions(
    0,
    (req, socketAddress) => stack.app.fetch(req, socketAddress),
    undefined,
    {
      upgradeFetch: (req, serveEnv) => stack.app.fetch(req, serveEnv),
      ...(heartbeatIntervalMs !== undefined ? { heartbeatIntervalMs } : {}),
    },
  );
  let received = 0;
  const receivedWaiters: { readonly count: number; readonly resolve: () => void }[] = [];
  const server = Bun.serve<KumikoWebSocketData>({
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
  return {
    nextMessages: (count) =>
      new Promise<void>((resolve) => receivedWaiters.push({ count: received + count, resolve })),
    stack,
    server,
    httpOrigin: `http://localhost:${server.port}`,
    url: (path) => `ws://localhost:${server.port}${path}`,
    cookie: async (sid) =>
      `${AUTH_COOKIE_BASE}=${await stack.jwt.sign(sid ? { ...TestUsers.user, sid } : TestUsers.user)}`,
  };
}

// Boots one harness per describe block.
function useHarness(...args: Parameters<typeof startHarness>): () => Harness {
  let harness: Harness;
  beforeAll(async () => {
    harness = await startHarness(...args);
  });
  afterAll(async () => {
    await harness.server.stop(true);
    await harness.stack.cleanup();
  });
  return () => harness;
}

type Session = { readonly sid?: string; readonly origin?: string };

/** Valid session cookie plus Origin, by default the server's own. */
async function sessionHeaders(
  harness: Harness,
  { sid, origin = harness.httpOrigin }: Session = {},
): Promise<{ Cookie: string; Origin: string }> {
  return { Cookie: await harness.cookie(sid), Origin: origin };
}

async function openSocket(harness: Harness, path: string, session?: Session) {
  const socket = connectSocket(harness.url(path), await sessionHeaders(harness, session));
  await socket.opened;
  return socket;
}

/** The echo route greets on open; this consumes and returns that greeting. */
async function openEcho(harness: Harness, session?: Session) {
  const socket = await openSocket(harness, "/api/ws/echo", session);
  const greeting: unknown = JSON.parse(String(await socket.next()));
  return { socket, greeting };
}

async function closeSocket(socket: ClientSocket): Promise<void> {
  socket.close();
  await socket.closed;
}

function upgradeAttempt(
  harness: Harness,
  path: string,
  headers: Record<string, string>,
): Promise<Response> {
  return fetch(`${harness.httpOrigin}${path}`, { headers: upgradeHeaders(headers) });
}

async function statusAndCode(res: Response) {
  return { status: res.status, code: await errorCode(res) };
}

const TAGS = ["a", "b", "c"];

function sendTaggedFrames(socket: ClientSocket): void {
  for (const tag of TAGS) socket.send(tag.repeat(OPEN_FRAME_BYTES));
}

async function nextTags(socket: ClientSocket): Promise<string[]> {
  const tags: string[] = [];
  for (const _ of TAGS) tags.push(String(await socket.next()).slice(0, 1));
  return tags;
}

function sendPastBufferLimit(socket: ClientSocket): void {
  const frameCount = WEBSOCKET_PENDING_BUFFER_LIMIT_BYTES / OPEN_FRAME_BYTES + 1;
  for (let sent = 0; sent < frameCount; sent += 1) socket.send("x".repeat(OPEN_FRAME_BYTES));
}

const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("r.webSocketRoute (integration) — same-host origin, no allowlist", () => {
  const harness = useHarness({ membershipQuery });

  test("no session → 401", async () => {
    const res = await upgradeAttempt(harness(), "/api/ws/echo", { Origin: harness().httpOrigin });
    expect(await statusAndCode(res)).toEqual({ status: 401, code: "unauthenticated" });
  });

  test("valid cookie + foreign Origin → 403 origin_not_allowed", async () => {
    const headers = await sessionHeaders(harness(), { origin: EVIL_ORIGIN });
    const res = await upgradeAttempt(harness(), "/api/ws/echo", headers);
    expect(await statusAndCode(res)).toEqual({ status: 403, code: "origin_not_allowed" });
  });

  test("valid cookie + no Origin → 403 origin_not_allowed", async () => {
    const Cookie = await harness().cookie();
    const res = await upgradeAttempt(harness(), "/api/ws/echo", { Cookie });
    expect(await statusAndCode(res)).toEqual({ status: 403, code: "origin_not_allowed" });
  });

  test("plain GET (no upgrade headers) → 426", async () => {
    const headers = await sessionHeaders(harness());
    const res = await fetch(`${harness().httpOrigin}/api/ws/echo`, { headers });
    expect(await statusAndCode(res)).toEqual({ status: 426, code: "websocket_upgrade_required" });
  });

  test("upgrade request on a server without the upgrade wiring → 501 websocket_upgrade_not_wired", async () => {
    const { httpOrigin, stack } = harness();
    const res = await stack.app.request(`${httpOrigin}/api/ws/echo`, {
      headers: upgradeHeaders({
        ...(await sessionHeaders(harness())),
        Host: new URL(httpOrigin).host,
      }),
    });
    expect(await statusAndCode(res)).toEqual({ status: 501, code: "websocket_upgrade_not_wired" });
  });

  test("connect() returning a Response rejects the upgrade with it", async () => {
    const headers = await sessionHeaders(harness());
    const res = await upgradeAttempt(harness(), "/api/ws/rejected", headers);
    expect(res.status).toBe(409);
  });

  test("same-host Origin + valid cookie opens and greets with the user id", async () => {
    const { socket, greeting } = await openEcho(harness());
    expect(greeting).toEqual({ userId: TestUsers.user.id });
    await closeSocket(socket);
  });

  test("echoes text and binary messages unchanged", async () => {
    const { socket } = await openEcho(harness());

    socket.send("hello ä");
    expect(await socket.next()).toBe("hello ä");

    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    socket.send(bytes);
    const echoed = await socket.next();
    if (!(echoed instanceof ArrayBuffer)) throw new Error("expected binary echo");
    expect(Array.from(new Uint8Array(echoed))).toEqual(Array.from(bytes));

    await closeSocket(socket);
  });

  test("async handlers run in arrival order even when an earlier one is slower", async () => {
    orderedGate = deferred();
    const socket = await openSocket(harness(), "/api/ws/ordered");
    const bothReceived = harness().nextMessages(2);
    socket.send("slow");
    socket.send("fast");
    // Both frames reached the server; unserialized handlers would now answer "fast" first.
    await bothReceived;
    orderedGate.resolve();
    expect(await socket.next()).toBe("slow");
    expect(await socket.next()).toBe("fast");
    await closeSocket(socket);
  });

  test("onClose runs and the signal aborts while onMessage hangs; queued messages never start", async () => {
    hangingClosed = deferred();
    hangingStarted.length = 0;
    hangingSignal = undefined;
    const socket = await openSocket(harness(), "/api/ws/hanging");
    const bothReceived = harness().nextMessages(2);
    socket.send("hangs");
    socket.send("queued");
    await bothReceived;
    await closeSocket(socket);
    await hangingClosed.promise;
    expect(heldSignal()?.aborted).toBe(true);
    expect(hangingStarted).toEqual(["hangs"]);
  });

  test("frames buffered while onOpen runs arrive in order once it finishes", async () => {
    openGate = deferred();
    openFinished = deferred();
    gatedOpenReceived.length = 0;
    const socket = await openSocket(harness(), "/api/ws/slow-open");
    const allReceived = harness().nextMessages(3);
    sendTaggedFrames(socket);
    await allReceived;
    expect(gatedOpenReceived).toEqual([]);
    openGate.resolve();
    expect(await nextTags(socket)).toEqual(TAGS);
    expect(gatedOpenReceived).toEqual(TAGS);
    await closeSocket(socket);
  });

  test("frames over the limit behind a slow onOpen close with 1013 and never reach onMessage", async () => {
    openGate = deferred();
    openFinished = deferred();
    gatedOpenReceived.length = 0;
    const socket = await openSocket(harness(), "/api/ws/slow-open");
    sendPastBufferLimit(socket);
    expect((await socket.closed).code).toBe(1013);
    openGate.resolve();
    await openFinished.promise;
    await nextTick();
    expect(gatedOpenReceived).toEqual([]);
  });

  test("frames queued behind a slow onMessage arrive in order once it finishes", async () => {
    messageGate = deferred();
    slowMessageStarted.length = 0;
    const socket = await openSocket(harness(), "/api/ws/slow-message");
    const allReceived = harness().nextMessages(3);
    sendTaggedFrames(socket);
    await allReceived;
    messageGate.resolve();
    expect(await nextTags(socket)).toEqual(TAGS);
    expect(slowMessageStarted).toEqual(TAGS);
    await closeSocket(socket);
  });

  test("frames over the limit behind a slow onMessage close with 1013 and never start", async () => {
    messageGate = deferred();
    slowMessageStarted.length = 0;
    const socket = await openSocket(harness(), "/api/ws/slow-message");
    sendPastBufferLimit(socket);
    expect((await socket.closed).code).toBe(1013);
    messageGate.resolve();
    await nextTick();
    expect(slowMessageStarted).toEqual(["x"]);
  });

  test("a message above maxMessageBytes closes the socket with 1009", async () => {
    const { socket } = await openEcho(harness());
    socket.send("x".repeat(MAX_MESSAGE_BYTES * 2));
    expect((await socket.closed).code).toBe(1009);
  });

  test("a throwing handler closes the socket with 1011", async () => {
    const socket = await openSocket(harness(), "/api/ws/explosive");
    socket.send("trigger");
    expect((await socket.closed).code).toBe(1011);
  });
});

describe("r.webSocketRoute (integration) — origin allowlist and session checker", () => {
  const revokedSessions = new Set<string>();
  const harness = useHarness({
    membershipQuery,
    allowedOrigins: [APP_ORIGIN],
    sessionChecker: async (sid) => (revokedSessions.has(sid) ? "revoked" : "live"),
  });

  test("an allowlisted Origin opens", async () => {
    const { socket, greeting } = await openEcho(harness(), { sid: "sid-live", origin: APP_ORIGIN });
    expect(greeting).toEqual({ userId: TestUsers.user.id });
    await closeSocket(socket);
  });

  test("the request's own host is NOT enough once an allowlist exists → 403", async () => {
    const headers = await sessionHeaders(harness(), { sid: "sid-live" });
    const res = await upgradeAttempt(harness(), "/api/ws/echo", headers);
    expect(await statusAndCode(res)).toEqual({ status: 403, code: "origin_not_allowed" });
  });

  test("a revoked session is rejected at the upgrade with 401", async () => {
    revokedSessions.add("sid-revoked");
    const headers = await sessionHeaders(harness(), { sid: "sid-revoked", origin: APP_ORIGIN });
    const res = await upgradeAttempt(harness(), "/api/ws/echo", headers);
    expect(res.status).toBe(401);
  });
});

describe("r.webSocketRoute (integration) — tenant lifecycle", () => {
  const lifecycle = { status: "active" };
  const harness = useHarness({
    membershipQuery,
    resolveTenantLifecycleStatus: async () => ({ status: lifecycle.status }),
  });

  test("a serving tenant opens", async () => {
    lifecycle.status = "active";
    const { socket, greeting } = await openEcho(harness());
    expect(greeting).toEqual({ userId: TestUsers.user.id });
    await closeSocket(socket);
  });

  test("a tenant in teardown is rejected at the upgrade with 410, like HTTP", async () => {
    lifecycle.status = "destroying";
    const headers = await sessionHeaders(harness());
    const res = await upgradeAttempt(harness(), "/api/ws/echo", headers);
    expect(await statusAndCode(res)).toEqual({ status: 410, code: "tenant_unavailable" });
  });
});

describe("r.webSocketRoute (integration) — per-user connection cap", () => {
  const harness = useHarness({ membershipQuery });

  test("the third socket gets 429; closing one frees a slot", async () => {
    limitedClosed = deferred();
    const headers = await sessionHeaders(harness());
    const first = connectSocket(harness().url("/api/ws/limited"), headers);
    const second = connectSocket(harness().url("/api/ws/limited"), headers);
    await first.opened;
    await second.opened;

    limitedConnectCalls = 0;
    const rejected = await upgradeAttempt(harness(), "/api/ws/limited", headers);
    expect(await statusAndCode(rejected)).toEqual({
      status: 429,
      code: "websocket_connection_limit",
    });
    // The slot is taken before connect, so a refused attempt never runs it.
    expect(limitedConnectCalls).toBe(0);

    first.close();
    // The route's onClose runs after the slot is released.
    await limitedClosed.promise;
    const third = await openSocket(harness(), "/api/ws/limited");

    second.close();
    third.close();
    await Promise.all([second.closed, third.closed]);
  });
});

describe("r.webSocketRoute (integration) — connect rejection frees the slot", () => {
  const harness = useHarness({ membershipQuery });

  test("a connect() Response does not leak the single slot", async () => {
    const headers = await sessionHeaders(harness());
    gatedRejects = true;
    // With a cap of 1, a leaked slot would turn the second refusal into a 429.
    expect((await upgradeAttempt(harness(), "/api/ws/gated", headers)).status).toBe(409);
    expect((await upgradeAttempt(harness(), "/api/ws/gated", headers)).status).toBe(409);

    gatedRejects = false;
    await closeSocket(await openSocket(harness(), "/api/ws/gated"));
  });
});

describe("r.webSocketRoute (integration) — revalidation on an open socket", () => {
  const HEARTBEAT_MS = 20;
  const revokedSessions = new Set<string>();
  const hangingSessions = new Set<string>();
  let currentRoles: readonly string[] = TestUsers.user.roles;
  const harness = useHarness(
    {
      membershipQuery,
      // In-memory checker: only a session listed in hangingSessions ever stalls.
      sessionChecker: (sid) =>
        hangingSessions.has(sid)
          ? new Promise(() => {})
          : Promise.resolve(
              revokedSessions.has(sid) ? "revoked" : { status: "live", roles: currentRoles },
            ),
    },
    HEARTBEAT_MS,
  );

  test("a session revoked while the socket is open closes it with 1008", async () => {
    const { socket } = await openEcho(harness(), { sid: "sid-revoked-live" });
    revokedSessions.add("sid-revoked-live");
    const closed = await socket.closed;
    expect(closed.code).toBe(1008);
    expect(closed.reason).toBe("session changed");
  });

  test("changed roles close an open socket with 1008", async () => {
    currentRoles = TestUsers.user.roles;
    const { socket } = await openEcho(harness(), { sid: "sid-roles" });
    currentRoles = [...TestUsers.user.roles, "ExtraRole"];
    expect((await socket.closed).code).toBe(1008);
    currentRoles = TestUsers.user.roles;
  });

  test("a session store that stops answering closes the socket with 1013", async () => {
    const { socket } = await openEcho(harness(), { sid: "sid-hang" });
    hangingSessions.add("sid-hang");
    const closed = await socket.closed;
    expect(closed.code).toBe(1013);
    expect(closed.reason).toBe("try again later");
  });
});
