import { afterEach, describe, expect, test } from "bun:test";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Hono } from "hono";
import * as z from "zod";
import { table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { tenantChannel } from "../../engine/constants.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { from } from "../../engine/ownership.ts";
import { createRegistry } from "../../engine/registry.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { authMiddleware } from "../auth-middleware.ts";
import { collectEntityReadAccess, collectEntityRowReadMaps } from "../entity-read-access.ts";
import { createJwtHelper } from "../jwt.ts";
import { requestContext } from "../request-context.ts";
import {
  type AccessInvalidationCredential,
  createSseBroker,
  type SseBroker,
  type SseEvent,
} from "../sse-broker.ts";
import {
  createSseRoute,
  SSE_MAX_CONNECTIONS_PER_USER,
  SSE_STALLED_CLIENT_TIMEOUT_MS,
  type SseRouteOptions,
} from "../sse-route.ts";
import { createSseRowSource } from "../sse-row-source.ts";
import { bearer, TEST_JWT_SECRET } from "./auth-stage.ts";

type FrameReader = ReadableStreamDefaultReader<Uint8Array>;

const USER_MAY_READ_USERS: SseRouteOptions = {
  anonymousLiveEntities: new Set(),
  entityReadAccess: new Map([["user", [{ roles: ["User"] }]]]),
};
const USER_CHANNEL = "tenant:00000000-0000-4000-8000-000000000001";
const CREATED_AT = "2026-01-01T00:00:00.000Z";

/** The SSE route behind the JWT middleware; `open` keeps the response's stream unread. */
function sseApp(broker: SseBroker, options = USER_MAY_READ_USERS, ttlSeconds?: number) {
  const jwt = createJwtHelper(TEST_JWT_SECRET, "kumiko", ttlSeconds);
  const app = new Hono();
  app.use("/api/*", authMiddleware(jwt));
  app.route("/api", createSseRoute(broker, options));
  const request = async (user: SessionUser = TestUsers.user, path = "/api/sse") =>
    app.request(path, { headers: bearer(await jwt.sign(user)) });
  const open = async (user?: SessionUser): Promise<FrameReader> =>
    (await request(user)).body!.getReader();
  return { app, request, open };
}

// The first frame is always the immediate heartbeat `ping`: return the first real frame.
async function readNextEntityFrame(reader: FrameReader): Promise<{ event: string; data: string }> {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) throw new Error("SSE stream ended before a non-ping frame arrived");
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const event = frame.match(/^event: (.*)$/m)?.[1];
      if (event !== undefined && event !== "ping") {
        return { event, data: frame.match(/^data: (.*)$/m)?.[1] ?? "" };
      }
    }
  }
}

const readId = async (reader: FrameReader): Promise<string> =>
  JSON.parse((await readNextEntityFrame(reader)).data).id;

const entityEvent = (type: string, id: string, version: number, extra: object = {}): SseEvent => {
  const aggregateType = type.split(".")[0];
  return { type, data: { id, aggregateType, version, createdAt: CREATED_AT, ...extra } };
};

const delivered = (data: Record<string, unknown>): SseEvent => ({
  type: "channel-in-app:event:delivered",
  data,
});

/** A broker that hands out what the route registered with it. */
function recordingBroker() {
  const send = Promise.withResolvers<(event: SseEvent) => void>();
  const invalidate = Promise.withResolvers<() => void>();
  const channels: string[] = [];
  const credentials: (AccessInvalidationCredential | undefined)[] = [];
  const released: string[] = [];
  const broker: SseBroker = {
    ...createSseBroker(),
    addClient: (channel, sendFn) => {
      channels.push(channel);
      send.resolve(sendFn);
      return "test-client-id";
    },
    removeClient: () => void released.push("client"),
    subscribeAccessInvalidation: (_userId, onInvalidate, credential) => {
      credentials.push(credential);
      invalidate.resolve(onInvalidate);
      return () => void released.push("subscription");
    },
  };
  const recorded = { channels, credentials, released };
  return { broker, send: send.promise, invalidate: invalidate.promise, ...recorded };
}

/** Opens a stream, sends the events to it and returns the first frame that reaches the client. */
async function firstFrame(
  events: readonly SseEvent[],
  options?: SseRouteOptions,
  user?: SessionUser,
) {
  const recording = recordingBroker();
  const reader = await sseApp(recording.broker, options).open(user);
  const send = await recording.send;
  for (const event of events) send(event);
  const { event, data } = await readNextEntityFrame(reader);
  await reader.cancel();
  return { event, wire: JSON.parse(data) };
}

describe("security", () => {
  test.each([
    ["without a query parameter", "/api/sse"],
    ["with a channel of the client's choice", "/api/sse?channel=tenant:999"],
    ["with channels of two other tenants", "/api/sse?channel=tenant:2&channel=tenant:3"],
  ])("subscribes to the authenticated tenant only: %s", async (_label, path) => {
    const recording = recordingBroker();
    const response = await sseApp(recording.broker).request(TestUsers.user, path);
    await recording.invalidate;
    await response.body!.cancel();
    expect(recording.channels).toEqual([USER_CHANNEL]);
  });

  test("rejects a request without a token", async () => {
    const { app } = sseApp(createSseBroker());
    expect((await app.request("/api/sse")).status).toBe(401);
  });
});

describe("frames", () => {
  test("an entity event is named after the entity, not the verb, and carries no payload", async () => {
    const leak = {
      payload: { changes: { email: "leak@example.test" } },
      email: "leak@example.test",
    };
    expect(await firstFrame([entityEvent("user.updated", "u1", 2, leak)])).toEqual({
      event: "user",
      wire: {
        id: "u1",
        aggregateType: "user",
        eventType: "user.updated",
        version: 2,
        createdAt: CREATED_AT,
      },
    });
  });

  test("an entity no query lets the connection's role read gets no frame", async () => {
    const hidden = entityEvent("export-job.created", "hidden", 1);
    const { event } = await firstFrame([hidden, entityEvent("user.created", "visible", 1)]);
    expect(event).toBe("user");
  });

  test("an event without aggregateType keeps its type as the frame name", async () => {
    const own = { id: "m1", userId: TestUsers.user.id, notificationType: "info", title: "Hi" };
    const { event } = await firstFrame([delivered(own)]);
    expect(event).toBe("channel-in-app:event:delivered");
  });

  test("frames addressed to another user or to nobody are dropped", async () => {
    const { wire } = await firstFrame([
      delivered({ id: "other", userId: TestUsers.admin.id, title: "not for you" }),
      delivered({ id: "nobody", title: "no addressee" }),
      delivered({ id: "mine", userId: TestUsers.user.id, title: "for you" }),
    ]);
    expect(wire.id).toBe("mine");
  });
});

describe("whose signals name the record", () => {
  const openToAll = { openToAll: { reason: "owner check lives in the handler" } };
  const fields = { title: createTextField({ personal: false, reason: "test_fixture" }) };
  const answer = { schema: z.object({}), handler: async () => ({}) };
  const registry = createRegistry([
    defineFeature("demo", (r) => {
      const access = { read: { Admin: "all", Driver: from("user:id", "assigneeId") } } as const;
      r.entity(createEntity({ name: "contract", table: "contracts", fields, access }));
      r.entity(createEntity({ name: "documentExtract", table: "document_extracts", fields }));
      const started = r.defineEvent("plan-started", z.object({}), { piiFields: "none" });
      r.projection({
        name: "plan",
        source: "subscription",
        table: pgTable("read_sse_route_plans", { id: pgUuid("id").primaryKey() }),
        apply: { [started.name]: async () => {} },
      });
      r.queryHandler({
        ...answer,
        name: "list-extracts",
        access: openToAll,
        liveEntities: ["documentExtract"],
      });
      r.queryHandler({
        ...answer,
        name: "list-contracts",
        access: { roles: ["Admin", "Driver"] },
        liveEntities: ["contract"],
      });
      r.queryHandler({
        ...answer,
        name: "current-plan",
        access: { roles: ["Admin"] },
        liveSources: ["subscription"],
      });
    }),
  ]);
  const byRegistry: SseRouteOptions = {
    anonymousLiveEntities: new Set(),
    entityReadAccess: collectEntityReadAccess(registry),
    entityRowReadMaps: collectEntityRowReadMaps(registry),
  };
  // Without row maps the openToAll rule alone has to hide the id.
  const extractOnly = { ...byRegistry, entityRowReadMaps: undefined };
  const draftOnly = { ...extractOnly, entityReadAccess: new Map([["form-draft", [openToAll]]]) };

  test.each<[string, SseRouteOptions, SessionUser, string]>([
    ["an entity readable through openToAll", draftOnly, TestUsers.user, "form-draft"],
    [
      "a camelCase entity under its kebab-case type",
      extractOnly,
      TestUsers.user,
      "document-extract",
    ],
    ["a role limited to its own rows", byRegistry, TestUsers.driver, "contract"],
    [
      "an event stream as live source, even to an admin",
      byRegistry,
      TestUsers.admin,
      "subscription",
    ],
  ])("no id or version: %s", async (_label, options, user, aggregateType) => {
    const updated = entityEvent(`${aggregateType}.updated`, "someone-elses", 4);
    const { event, wire } = await firstFrame([updated], options, user);
    expect(event).toBe(aggregateType);
    expect(wire).toMatchObject({ aggregateType });
    expect(wire).not.toHaveProperty("id");
    expect(wire).not.toHaveProperty("version");
  });

  test("a role that reads every row gets id and version", async () => {
    const updated = entityEvent("contract.updated", "unassigned-contract", 4);
    const { wire } = await firstFrame([updated], byRegistry, TestUsers.admin);
    expect(wire).toMatchObject({ id: "unassigned-contract", version: 4 });
  });
});

describe("the end of a stream", () => {
  const session: SessionUser = { ...TestUsers.user, sid: "sid-1" };
  const readToEnd = async (reader: FrameReader) => {
    while (!(await reader.read()).done);
  };

  test("access invalidation, subscribed per session, releases client and subscription once", async () => {
    const recording = recordingBroker();
    const reader = await sseApp(recording.broker).open(session);
    const invalidate = await recording.invalidate;
    expect(recording.credentials).toStrictEqual([{ sid: "sid-1" }]);
    invalidate();
    await readToEnd(reader);
    expect(recording.released.sort()).toEqual(["client", "subscription"]);
  });

  test("a stream outlasting its JWT ends on its own and releases both once", async () => {
    const recording = recordingBroker();
    // exp is floor(now) + ttl: with a 1 s TTL the token can expire before the request is verified,
    // the route never subscribes and the test hangs. 2 s leaves at least 1 s.
    const reader = await sseApp(recording.broker, USER_MAY_READ_USERS, 2).open(session);
    await recording.invalidate;
    await readToEnd(reader);
    expect(recording.released.sort()).toEqual(["client", "subscription"]);
  });
});

describe("backpressure", () => {
  const channel = tenantChannel(TestUsers.user.tenantId);

  async function openClients(count: number) {
    const clock = { now: 0 };
    const broker = createSseBroker();
    const { open } = sseApp(broker, { ...USER_MAY_READ_USERS, now: () => clock.now });
    const readers = await Promise.all(Array.from({ length: count }, () => open()));
    await waitFor(async () => expect(broker.getClientCount(channel)).toBe(count));
    const push = (n: number) =>
      broker.pushToChannel(channel, entityEvent("user.updated", `u${n}`, n + 1));
    return { clock, broker, readers, push };
  }

  test("a reading client receives a burst far above the old queue limit", async () => {
    const { broker, readers, push } = await openClients(1);
    const burst = Array.from({ length: 1000 }, (_, n) => n);
    for (const n of burst) push(n);
    const ids: string[] = [];
    for (const _ of burst) ids.push(await readId(readers[0]!));
    expect(ids).toEqual(burst.map((n) => `u${n}`));
    expect(broker.getClientCount(channel)).toBe(1);
    await readers[0]!.cancel();
  });

  test("a client without progress past the stall timeout is dropped, others keep receiving", async () => {
    const { clock, broker, readers, push } = await openClients(2);
    const fastReader = readers[1]!;
    for (const n of [0, 1, 2]) {
      push(n);
      expect(await readId(fastReader)).toBe(`u${n}`);
    }
    expect(broker.getClientCount(channel)).toBe(2);

    // let the fast client's last write settle before the clock jumps
    await Bun.sleep(0);
    clock.now += SSE_STALLED_CLIENT_TIMEOUT_MS + 1;
    push(3);
    expect(await readId(fastReader)).toBe("u3");
    expect(broker.getClientCount(channel)).toBe(1);
    push(4);
    expect(await readId(fastReader)).toBe("u4");
    await fastReader.cancel();
  });
});

describe("connection limit", () => {
  const bodies: ReadableStream<Uint8Array>[] = [];
  afterEach(async () => {
    await Promise.all(bodies.splice(0).map((body) => body.cancel()));
  });

  async function fullQuota() {
    const { request } = sseApp(createSseBroker());
    const connect = async (user?: SessionUser) => {
      const response = await request(user);
      if (response.status === 200) bodies.push(response.body!);
      return response;
    };
    const statuses: number[] = [];
    for (let n = 0; n < SSE_MAX_CONNECTIONS_PER_USER; n += 1)
      statuses.push((await connect()).status);
    return { connect, statuses };
  }

  test("the connection beyond the quota gets 429, another user is not affected", async () => {
    const { connect, statuses } = await fullQuota();
    expect(statuses).toEqual(Array(SSE_MAX_CONNECTIONS_PER_USER).fill(200));
    const rejected = await connect();
    expect(rejected.status).toBe(429);
    expect(await rejected.json()).toMatchObject({ error: { code: "sse_connection_limit" } });
    expect((await connect(TestUsers.admin)).status).toBe(200);
  });

  test("closing a stream frees its slot", async () => {
    const { connect } = await fullQuota();
    expect((await connect()).status).toBe(429);
    await bodies.shift()!.cancel();
    await waitFor(async () => expect((await connect()).status).toBe(200));
  });
});

test("a row load that runs into its timeout is cancelled and costs only the row", async () => {
  const fields = { title: createTextField({ personal: false, reason: "test_fixture" }) };
  const admins = { access: { roles: ["Admin"] } };
  const registry = createRegistry([
    defineFeature("demo", (r) => {
      const thing = createEntity({ name: "thing", table: "row_source_things", fields });
      r.crud(thing, { write: admins, read: admins });
    }),
  ]);
  let signal: AbortSignal | undefined;
  const source = createSseRowSource({
    registry,
    windowMs: 0,
    loadTimeoutMs: 1,
    query: () => {
      signal = requestContext.get()?.signal;
      return new Promise(() => {});
    },
  });
  expect(source.mayCarryRow(TestUsers.admin, "thing")).toBe(true);
  expect(await source.loadRow(TestUsers.admin, "thing", "id-1", 1)).toBeUndefined();
  expect(signal?.aborted).toBe(true);
});
