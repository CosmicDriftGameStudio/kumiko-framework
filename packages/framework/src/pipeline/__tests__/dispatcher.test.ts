import { describe, expect, spyOn, test } from "bun:test";
import {
  createRecordingProvider,
  expectError,
  type RecordingProvider,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { PostQueryHookFn } from "@cosmicdrift/kumiko-types/hooks";
import * as z from "zod";
import type { SseBroker } from "../../api/sse-broker.ts";
import {
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
  defineWriteHandler,
  type FeatureDefinition,
} from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { createSecret } from "../../secrets/types.ts";
import { createTestUser } from "../../seeding/seed-users.ts";
import { createDispatcher } from "../dispatcher.ts";
import { type IdempotencyGuard, SECRET_RESULT_TTL_SECONDS } from "../idempotency.ts";

const admin = createTestUser({ roles: ["Admin"] });
const guest = createTestUser({ roles: ["Guest"] });
const openAccess = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const itemEntity = createEntity({
  name: "item",
  table: "Items",
  fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
});
const emptySchema = z.object({}).passthrough();
const dispatcherFor = (feature: FeatureDefinition) =>
  createDispatcher(createRegistry([feature]), {});

const streamCleanupState = { closed: false };

const echoFeature = defineFeature("echo", (r) => {
  r.entity(itemEntity);
  r.writeHandler({
    name: "item:create",
    schema: z.object({ name: z.string().min(1) }),
    handler: async (event) => ({ isSuccess: true, data: { name: event.payload.name } }),
    access: { roles: ["Admin"] },
  });
  r.queryHandler({
    name: "item:list",
    schema: z.object({ search: z.string().optional() }),
    handler: async (query) => ({ items: [], search: query.payload.search }),
    access: openAccess,
  });
  r.streamHandler({
    name: "item:tail",
    schema: z.object({ count: z.number().int().min(0) }),
    handler: async function* (query) {
      for (let i = 0; i < query.payload.count; i++) yield { i };
    },
    access: { roles: ["Admin"] },
  });
  r.streamHandler({
    name: "item:tail-leak",
    schema: z.object({}),
    handler: async function* () {
      yield { apiKey: createSecret("leak-me") };
    },
    access: { roles: ["Admin"] },
  });
  r.streamHandler({
    name: "item:tail-cleanup",
    schema: z.object({}),
    handler: async function* () {
      try {
        yield { i: 0 };
        yield { i: 1 };
      } finally {
        streamCleanupState.closed = true;
      }
    },
    access: { roles: ["Admin"] },
  });
  r.hook({
    type: "validation",
    target: "item:create",
    handler: (data) =>
      data["name"] === "forbidden" ? [{ field: "name", error: "forbidden_name" }] : null,
  });
});

const echo = () => dispatcherFor(echoFeature);

describe("dispatcher.write", () => {
  const create = "echo:write:item:create";

  test("validates payload and calls handler", async () => {
    const result = await echo().write(create, { name: "Test" }, admin);
    expect(result).toEqual({ isSuccess: true, data: { name: "Test" } });
  });

  test.each([
    ["rejects invalid payload", create, { name: "" }, admin, "validation_error"],
    ["rejects unauthorized user", create, { name: "Test" }, guest, "access_denied"],
    ["returns error for unknown handler", "nonexistent", {}, admin, "not_found"],
  ])("%s", async (_name, handler, payload, user, code) => {
    const result = await echo().write(handler, payload, user);
    expect(result).toMatchObject({ isSuccess: false, error: { code } });
  });

  // The es-ops seed/job dispatcher has no RateLimitResolver: an ip-bucketed handler must skip the
  // limit there (no client IP), a user-bucketed one must fail loud instead of running uncapped.
  const rateLimited = (name: string, per: "ip+handler" | "user") =>
    dispatcherFor(
      defineFeature(name, (r) => {
        r.entity(itemEntity);
        r.writeHandler({
          name: "item:create",
          schema: z.object({ name: z.string() }),
          handler: async (event) => ({ isSuccess: true, data: { name: event.payload.name } }),
          access: openAccess,
          rateLimit: { per, limit: 3, windowSeconds: 60 },
        });
      }),
    );

  test("ip-bucketed handler with no IP + no resolver skips rate-limit (seed/job path)", async () => {
    const dispatcher = rateLimited("rl", "ip+handler");
    const result = await dispatcher.write("rl:write:item:create", { name: "seeded" }, admin);
    expect(result.isSuccess).toBe(true);
  });

  test("user-bucketed handler without RateLimitResolver → internal_error", async () => {
    const dispatcher = rateLimited("rl-user", "user");
    const result = await dispatcher.write("rl-user:write:item:create", { name: "no-run" }, admin);
    expect(result).toMatchObject({
      isSuccess: false,
      error: {
        code: "internal_error",
        message: expect.stringMatching(/RateLimitResolver is configured/),
      },
    });
  });

  test("ctx.user is a convenience alias for event.user (same value)", async () => {
    const captured: { fromEvent?: unknown; fromCtx?: unknown } = {};
    const aliasFeature = defineFeature("alias", (r) => {
      r.entity(itemEntity);
      r.writeHandler({
        name: "item:create",
        schema: z.object({ name: z.string() }),
        handler: async (event, ctx) => {
          captured.fromEvent = event.user;
          captured.fromCtx = ctx.user;
          return { isSuccess: true, data: {} };
        },
        access: { roles: ["Admin"] },
      });
    });
    const dispatcher = dispatcherFor(aliasFeature);
    const res = await dispatcher.write("alias:write:item:create", { name: "x" }, admin);
    expect(res.isSuccess).toBe(true);
    expect(captured.fromCtx).toBe(captured.fromEvent);
    expect(captured.fromCtx).toMatchObject({ id: admin.id });
  });

  test("runs validation hooks", async () => {
    const result = await echo().write(create, { name: "forbidden" }, admin);
    const hookError = expect.objectContaining({ code: "forbidden_name" });
    expect(result).toMatchObject({
      isSuccess: false,
      error: { code: "validation_error", details: { fields: expect.arrayContaining([hookError]) } },
    });
  });
});

describe("dispatcher.query", () => {
  test("validates and calls query handler", async () => {
    const result = await echo().query("echo:query:item:list", { search: "hello" }, admin);
    expect(result).toEqual({ items: [], search: "hello" });
  });

  test.each([
    [
      "rejects invalid query payload",
      "echo:query:item:list",
      { search: 123 },
      "validation_error",
      400,
    ],
    ["throws for unknown query handler", "nonexistent", {}, "not_found", 404],
  ])("%s", async (_name, handler, payload, code, httpStatus) => {
    await expect(echo().query(handler, payload, admin)).rejects.toMatchObject({ code, httpStatus });
  });
});

const brokerStub = (subscribe: SseBroker["subscribeAccessInvalidation"]): SseBroker => ({
  addClient: () => "c",
  removeClient() {},
  pushToChannel() {},
  getClientCount: () => 0,
  getTotalClientCount: () => 0,
  subscribeAccessInvalidation: subscribe,
  publishAccessInvalidation() {},
});

const tailFeature = (name: string, handler: () => AsyncGenerator<{ i: number }>) =>
  defineFeature(name, (r) => {
    r.streamHandler({ name: "tail", schema: z.object({}), handler, access: openAccess });
  });

function recordingDispatcher(feature: FeatureDefinition) {
  const provider = createRecordingProvider();
  const dispatcher = createDispatcher(createRegistry([feature]), {
    tracer: provider.tracer,
    meter: provider.meter,
  });
  return { provider, dispatcher };
}

const durationLabels = (provider: RecordingProvider) =>
  provider.metricEvents.find(
    (e) =>
      e.type === "histogram.observe" && e.name === "kumiko_dispatcher_handler_duration_seconds",
  )?.labels;

describe("dispatcher.stream", () => {
  test("validates and calls stream handler, yielding chunks in order", async () => {
    const stream = echo().stream("echo:stream:item:tail", { count: 3 }, admin);
    expect(await Array.fromAsync(stream)).toEqual([{ i: 0 }, { i: 1 }, { i: 2 }]);
  });

  test("gates fire on first pull, not on the stream() call itself", async () => {
    const stream = echo().stream("echo:stream:item:tail", { count: -1 }, admin);
    await expect(Array.fromAsync(stream)).rejects.toMatchObject({
      code: "validation_error",
      httpStatus: 400,
    });
  });

  const tail = "echo:stream:item:tail";
  const leak = "echo:stream:item:tail-leak";
  const leakError = { message: expect.stringContaining("Secret<> leaked") };
  const notFound = { code: "not_found", httpStatus: 404 };

  test.each([
    ["rejects unauthorized user", tail, { count: 1 }, guest, { code: "access_denied" }],
    ["throws for unknown stream handler", "nonexistent", {}, admin, notFound],
    ["a Secret<> in a chunk aborts the stream instead of leaking", leak, {}, admin, leakError],
  ])("%s", async (_name, handler, payload, user, error) => {
    const stream = echo().stream(handler, payload, user);
    await expect(Array.fromAsync(stream)).rejects.toMatchObject(error);
  });

  test("access invalidation mid-stream rejects with AccessDeniedError and unsubscribes", async () => {
    let onInvalidate: (() => void) | undefined;
    let unsubscribeCalls = 0;
    const broker = brokerStub((_userId, callback) => {
      onInvalidate = callback;
      return () => {
        unsubscribeCalls++;
      };
    });
    const { promise: hang, resolve: releaseHang } = Promise.withResolvers<void>();
    const revokeFeature = tailFeature("revoke", async function* () {
      yield { i: 0 };
      await hang;
      yield { i: 1 };
      releaseHang();
    });
    const dispatcher = createDispatcher(createRegistry([revokeFeature]), {}, { sseBroker: broker });
    const gen = dispatcher.stream("revoke:stream:tail", {}, admin);
    expect((await gen.next()).value).toEqual({ i: 0 });
    expect(onInvalidate).toBeDefined();
    // Revoke during the idle second pull: heartbeat-only SSE streams must die without a next chunk.
    const second = gen.next();
    onInvalidate?.();
    await expect(second).rejects.toMatchObject({
      code: "access_denied",
      message: expect.stringContaining("access revoked mid-stream"),
    });
    expect(unsubscribeCalls).toBe(1);
  });

  test("an idle stream ends with UnauthenticatedError when its token expires and cleans up once", async () => {
    let unsubscribeCalls = 0;
    let handlerCleanups = 0;
    const broker = brokerStub(() => () => {
      unsubscribeCalls++;
    });
    const { promise: hang, resolve: releaseHang } = Promise.withResolvers<void>();
    const expiryFeature = tailFeature("expiry", async function* () {
      try {
        yield { i: 0 };
        await hang;
        yield { i: 1 };
      } finally {
        handlerCleanups++;
      }
    });
    const dispatcher = createDispatcher(createRegistry([expiryFeature]), {}, { sseBroker: broker });
    const gen = dispatcher.stream("expiry:stream:tail", {}, admin, {
      tokenExpiresAtSec: Date.now() / 1000 + 0.05,
    });
    expect((await gen.next()).value).toEqual({ i: 0 });
    await expect(gen.next()).rejects.toMatchObject({
      code: "unauthenticated",
      message: expect.stringContaining("token expired mid-stream"),
    });
    releaseHang();
    await waitFor(() => handlerCleanups === 1);
    expect(handlerCleanups).toBe(1);
    expect(unsubscribeCalls).toBe(1);
  });

  test("consumer breaking out of for-await runs the handler generator's finally block", async () => {
    streamCleanupState.closed = false;
    for await (const _chunk of echo().stream("echo:stream:item:tail-cleanup", {}, admin)) break;
    expect(streamCleanupState.closed).toBe(true);
  });

  test("activates the dispatcher span in observabilityContext for every pull, not just the first", async () => {
    const nestedFeature = defineFeature("nested", (r) => {
      r.streamHandler({
        name: "tail",
        schema: z.object({ count: z.number().int().min(0) }),
        handler: async function* (query, handlerCtx) {
          for (let i = 0; i < query.payload.count; i++) {
            handlerCtx.obs.tracer.startSpan("nested.child").end();
            yield { i };
          }
        },
        access: openAccess,
      });
    });
    const { provider, dispatcher } = recordingDispatcher(nestedFeature);
    await Array.fromAsync(dispatcher.stream("nested:stream:tail", { count: 3 }, admin));

    const dispatcherSpan = provider.spansByName("kumiko.dispatcher.handler")[0]!;
    const childSpans = provider.spansByName("nested.child");
    expect(childSpans).toHaveLength(3);
    for (const child of childSpans) expect(child.parentSpanId).toBe(dispatcherSpan.spanId);
  });

  test("a close-time error on an otherwise-clean stream is reported, not swallowed", async () => {
    const closeFailFeature = tailFeature("closefail", async function* () {
      try {
        yield { i: 0 };
        yield { i: 1 };
      } finally {
        // biome-ignore lint/correctness/noUnsafeFinally: deliberately simulating a handler whose close-time cleanup fails
        throw new Error("close-boom");
      }
    });
    const { provider, dispatcher } = recordingDispatcher(closeFailFeature);
    for await (const _chunk of dispatcher.stream("closefail:stream:tail", {}, admin)) break;

    const errorCounters = provider.metricEvents.filter(
      (e) => e.type === "counter.inc" && e.name === "kumiko_dispatcher_handler_errors_total",
    );
    expect(errorCounters).toHaveLength(1);
    expect(provider.spansByName("kumiko.dispatcher.handler")[0]!.status).toBe("error");
  });

  test("draining a stream to completion emits outcome:completed", async () => {
    const feature = tailFeature("complete", async function* () {
      yield { i: 0 };
      yield { i: 1 };
    });
    const { provider, dispatcher } = recordingDispatcher(feature);
    await Array.fromAsync(dispatcher.stream("complete:stream:tail", {}, admin));
    expect(durationLabels(provider)).toMatchObject({
      handler: "complete:stream:tail",
      success: "true",
      outcome: "completed",
    });
  });

  test("generator.return() mid-stream emits outcome:aborted, not completed", async () => {
    const feature = tailFeature("abort", async function* () {
      yield { i: 0 };
      yield { i: 1 };
      yield { i: 2 };
    });
    const { provider, dispatcher } = recordingDispatcher(feature);
    const gen = dispatcher.stream("abort:stream:tail", {}, admin);
    expect((await gen.next()).value).toEqual({ i: 0 });
    await gen.return(undefined);
    expect(durationLabels(provider)).toMatchObject({
      handler: "abort:stream:tail",
      success: "true",
      outcome: "aborted",
    });
  });
});

// Standalone queries (no colon, e.g. "dashboard") map to no entity; their hooks must still fire.
describe("dispatcher.query postQuery hooks", () => {
  const queryWithHook = (name: string, answer: Record<string, unknown>, hook: PostQueryHookFn) => {
    const feature = defineFeature(name, (r) => {
      r.queryHandler({
        name: "dashboard",
        schema: z.object({}),
        handler: async () => answer,
        access: openAccess,
      });
      r.hook({ type: "postQuery", target: "dashboard", handler: hook });
    });
    return dispatcherFor(feature).query(`${name}:query:dashboard`, {}, admin);
  };

  test("handler-keyed postQuery hook fires on a standalone (no-colon) query", async () => {
    const result = queryWithHook("dash", { count: 1 }, async ({ entityName, rows }) => {
      expect(entityName).toBeUndefined();
      return { rows: rows.map((row) => ({ ...row, enriched: true })) };
    });
    expect(await result).toEqual({ count: 1, enriched: true });
  });

  // `rows: null` means "nothing found": single-object branch, not the list branch ([...null]).
  test("postQuery hook does not run for a result with rows:null (not an array)", async () => {
    const answer = { rows: null, nextCursor: null };
    const result = queryWithHook("nullrows", answer, async ({ rows }) => ({ rows }));
    expect(await result).toEqual({ rows: null, nextCursor: null });
  });

  test("single-object postQuery hook returning ≠1 row throws", async () => {
    const result = queryWithHook("multi", { count: 1 }, async ({ rows }) => ({
      rows: [...rows, ...rows],
    }));
    await expect(result).rejects.toThrow(/must return exactly one row, got 2/);
  });
});

describe("dispatcher.command", () => {
  test("executes write handler without returning data", async () => {
    await expect(
      echo().command("echo:write:item:create", { name: "Fire" }, admin),
    ).resolves.toBeUndefined();
  });

  test("still validates and checks access", async () => {
    await expect(echo().command("echo:write:item:create", { name: "Test" }, guest)).rejects.toThrow(
      /access/i,
    );
  });
});

describe("dispatcher.write idempotency", () => {
  const idempotentEcho = () =>
    createDispatcher(
      createRegistry([echoFeature]),
      {},
      { idempotency: createMockIdempotencyGuard() },
    );

  test("duplicate requestId returns cached result", async () => {
    const dispatcher = idempotentEcho();
    const create = (name: string) =>
      dispatcher.write("echo:write:item:create", { name }, admin, "req-001");
    expect(await create("Once")).toEqual({ isSuccess: true, data: { name: "Once" } });
    // A second handler run would echo "Twice".
    expect(await create("Twice")).toEqual({ isSuccess: true, data: { name: "Once" } });
  });

  test("different requestIds execute separately", async () => {
    const dispatcher = idempotentEcho();
    const create = (name: string, requestId: string) =>
      dispatcher.write("echo:write:item:create", { name }, admin, requestId);
    expect(await create("A", "req-a")).toEqual({ isSuccess: true, data: { name: "A" } });
    expect(await create("B", "req-b")).toEqual({ isSuccess: true, data: { name: "B" } });
  });

  const keys = defineFeature("keys", (r) => {
    r.writeHandler(
      defineWriteHandler({
        name: "mint",
        returnsSecret: true,
        schema: emptySchema,
        handler: async () => ({ isSuccess: true, data: { token: "shown-once" } }),
        access: { roles: ["Admin"] },
      }),
    );
  });

  test.each([
    ["a plain batch keeps the default", ["echo:write:item:create"], undefined],
    ["a returnsSecret command", ["keys:write:mint"], SECRET_RESULT_TTL_SECONDS],
    [
      "a batch holding one",
      ["echo:write:item:create", "keys:write:mint"],
      SECRET_RESULT_TTL_SECONDS,
    ],
  ])("result lifetime: %s", async (_name, types, maxTtlSeconds) => {
    const guard = createMockIdempotencyGuard();
    const store = spyOn(guard, "store");
    const dispatcher = createDispatcher(
      createRegistry([echoFeature, keys]),
      {},
      { idempotency: guard },
    );
    const result = await dispatcher.batch(
      types.map((type) => ({ type, payload: { name: "a" } })),
      admin,
      "req-ttl",
    );
    expect(result.isSuccess).toBe(true);
    expect(store.mock.calls[0]?.[5]).toBe(maxTtlSeconds);
  });
});

describe("dispatcher feature-gate", () => {
  const toggled = defineFeature("toggled", (r) => {
    r.toggleable({ default: true });
    r.entity(
      createEntity({
        name: "widget",
        table: "Widgets",
        fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
    );
    r.queryHandler({
      name: "widget:list",
      schema: emptySchema,
      handler: async () => ({ items: [] }),
      access: openAccess,
    });
    r.writeHandler({
      name: "widget:create",
      schema: z.object({ name: z.string() }),
      handler: async (event) => ({ isSuccess: true, data: { name: event.payload.name } }),
      access: { roles: ["Admin"] },
    });
    r.streamHandler({
      name: "widget:tail",
      schema: emptySchema,
      // Endless, so the mid-stream toggle-off test finds the generator still open.
      handler: async function* () {
        for (let i = 0; ; i++) yield { i };
      },
      access: openAccess,
    });
  });

  const user = createTestUser({ id: "u1", roles: ["Admin"] });
  const list = "toggled:query:widget:list";
  const create = "toggled:write:widget:create";
  const disabledError = /feature toggled is disabled/;

  function gatedDispatcher(disabled: Set<string>) {
    const registry = createRegistry([toggled]);
    return createDispatcher(
      registry,
      {},
      {
        effectiveFeatures: () =>
          new Set([...registry.features.keys()].filter((name) => !disabled.has(name))),
      },
    );
  }

  test("query of disabled feature throws FeatureDisabledError", async () => {
    const disabled = new Set<string>();
    const dispatcher = gatedDispatcher(disabled);
    await expect(dispatcher.query(list, {}, user)).resolves.toEqual({ items: [] });

    disabled.add("toggled");
    await expect(dispatcher.query(list, {}, user)).rejects.toThrow(disabledError);

    disabled.delete("toggled");
    await expect(dispatcher.query(list, {}, user)).resolves.toEqual({ items: [] });
  });

  test("disabling the feature mid-stream aborts an already-open stream", async () => {
    const disabled = new Set<string>();
    const gen = gatedDispatcher(disabled).stream("toggled:stream:widget:tail", {}, user);
    expect((await gen.next()).value).toEqual({ i: 0 });

    disabled.add("toggled");
    await expect(gen.next()).rejects.toThrow(disabledError);
  });

  test("write of disabled feature returns WriteFailure with feature_disabled reason", async () => {
    const dispatcher = gatedDispatcher(new Set(["toggled"]));
    const result = await dispatcher.write(create, { name: "x" }, user);
    expect(result).toMatchObject({
      isSuccess: false,
      error: {
        code: "feature_disabled",
        details: { reason: "feature_disabled", feature: "toggled" },
      },
    });
  });

  test("no effectiveFeatures callback → gate is pass-through", async () => {
    await expect(dispatcherFor(toggled).query(list, {}, user)).resolves.toEqual({ items: [] });
  });

  // Live trial: the sync resolver omits the feature, the async trialGate on the cold path decides.
  test("trialGate: disabled feature is allowed when trialGate returns true", async () => {
    let trialOpen = false;
    const effectiveFeatures = Object.assign(() => new Set<string>(), {
      trialGate: async (_tenantId: TenantId, feature: string) => trialOpen && feature === "toggled",
    });
    const dispatcher = createDispatcher(createRegistry([toggled]), {}, { effectiveFeatures });

    await expect(dispatcher.query(list, {}, user)).rejects.toThrow(disabledError);
    const writeClosed = await dispatcher.write(create, { name: "x" }, user);
    expect(writeClosed).toMatchObject({ isSuccess: false, error: { code: "feature_disabled" } });

    // Open trial: the write passes the gate, it may still fail on the missing DB.
    trialOpen = true;
    await expect(dispatcher.query(list, {}, user)).resolves.toEqual({ items: [] });
    const writeOpen = await dispatcher.write(create, { name: "x" }, user);
    expect(writeOpen).not.toMatchObject({ error: { code: "feature_disabled" } });
  });

  test("per-tenant gating: Tenant A passes, Tenant B gets feature_disabled", async () => {
    const tenantA = "00000000-0000-4000-8000-0000000000a1" as TenantId;
    const tenantB = "00000000-0000-4000-8000-0000000000b2" as TenantId;
    const dispatcher = createDispatcher(
      createRegistry([toggled]),
      {},
      {
        effectiveFeatures: (tenantId) => (tenantId === tenantA ? new Set(["toggled"]) : new Set()),
      },
    );
    const userA = createTestUser({ id: "u-a", tenantId: tenantA, roles: ["Admin"] });
    const userB = createTestUser({ id: "u-b", tenantId: tenantB, roles: ["Admin"] });

    await expect(dispatcher.query(list, {}, userA)).resolves.toEqual({ items: [] });
    await expect(dispatcher.query(list, {}, userB)).rejects.toThrow(disabledError);
    expect((await dispatcher.write(create, { name: "from-a" }, userA)).isSuccess).toBe(true);
    expect(await dispatcher.write(create, { name: "from-b" }, userB)).toMatchObject({
      isSuccess: false,
      error: { code: "feature_disabled" },
    });
  });

  const hasFeatureProbe = (feature: string) =>
    defineFeature("probe", (r) => {
      r.queryHandler({
        name: "check",
        schema: emptySchema,
        handler: async (_event, ctx) => ({ enabled: await ctx.hasFeature(feature) }),
        access: openAccess,
      });
    });

  test("ctx.hasFeature is current-user-scoped", async () => {
    const tenantA = "00000000-0000-4000-8000-0000000000a3" as TenantId;
    const tenantB = "00000000-0000-4000-8000-0000000000b4" as TenantId;
    const dispatcher = createDispatcher(
      createRegistry([toggled, hasFeatureProbe("toggled")]),
      {},
      {
        effectiveFeatures: (tenantId) =>
          tenantId === tenantA ? new Set(["toggled", "probe"]) : new Set(["probe"]),
      },
    );
    const userA = createTestUser({ id: "u-a2", tenantId: tenantA, roles: ["Admin"] });
    const userB = createTestUser({ id: "u-b2", tenantId: tenantB, roles: ["Admin"] });

    await expect(dispatcher.query("probe:query:check", {}, userA)).resolves.toEqual({
      enabled: true,
    });
    await expect(dispatcher.query("probe:query:check", {}, userB)).resolves.toEqual({
      enabled: false,
    });
  });

  // An always-on feature checks a trial-tier companion (like branding/tokens.query does with
  // BRANDING_CSS_FEATURE); the sync resolver never carries it, so trialGate must be consulted.
  test("ctx.hasFeature falls back to trialGate for a companion feature the tenant doesn't own", async () => {
    const trialTenant = "00000000-0000-4000-8000-0000000000c5" as TenantId;
    const plainTenant = "00000000-0000-4000-8000-0000000000d6" as TenantId;
    const effectiveFeatures = Object.assign(() => new Set(["probe"]), {
      trialGate: async (tenantId: TenantId, feature: string) =>
        tenantId === trialTenant && feature === "premium-companion",
    });
    const registry = createRegistry([hasFeatureProbe("premium-companion")]);
    const dispatcher = createDispatcher(registry, {}, { effectiveFeatures });
    const trialUser = createTestUser({ id: "u-c5", tenantId: trialTenant, roles: ["Admin"] });
    const plainUser = createTestUser({ id: "u-d6", tenantId: plainTenant, roles: ["Admin"] });

    await expect(dispatcher.query("probe:query:check", {}, trialUser)).resolves.toEqual({
      enabled: true,
    });
    await expect(dispatcher.query("probe:query:check", {}, plainUser)).resolves.toEqual({
      enabled: false,
    });
  });
});

describe("write-handler shape guard", () => {
  // A handler returning `{ id }` instead of a WriteResult used to crash with an obscure error.
  test("handler returning a non-WriteResult shape → InternalError with actionable hint", async () => {
    const broken = defineFeature("broken", (r) => {
      r.entity(itemEntity);
      r.writeHandler({
        name: "item:create",
        schema: z.object({ name: z.string() }),
        handler: // biome-ignore lint/suspicious/noExplicitAny: deliberate wrong-shape return for the test
          async (event) => ({ id: "x", name: event.payload.name }) as any,
        access: { roles: ["Admin"] },
      });
    });
    const dispatcher = dispatcherFor(broken);
    const result = await dispatcher.write("broken:write:item:create", { name: "test" }, admin);

    expectError(result);
    expect(result.error.code).toBe("internal_error");
    expect(result.error.message).toContain("invalid shape");
    expect(result.error.message).toContain("defineWriteHandler");
  });
});

describe("dispatcher context.geoTzProvider (680/1)", () => {
  // A typo in the property forwarding would turn the injection into a silent no-op.
  test("ctx.tz.fromCoordinates reaches the app-injected geoTzProvider through a real dispatch", async () => {
    const geoFeature = defineFeature("geo", (r) => {
      r.queryHandler({
        name: "resolve-zone",
        schema: z.object({ latitude: z.number(), longitude: z.number() }),
        handler: async (query, ctx) => ({
          zone: await ctx.tz.fromCoordinates({
            latitude: query.payload.latitude,
            longitude: query.payload.longitude,
          }),
        }),
        access: openAccess,
      });
    });
    const calls: Array<{ latitude: number; longitude: number }> = [];
    const dispatcher = createDispatcher(createRegistry([geoFeature]), {
      geoTzProvider: {
        fromCoordinates: ({ latitude, longitude }) => {
          calls.push({ latitude, longitude });
          return "Europe/Berlin";
        },
      },
    });
    const berlin = { latitude: 52.52, longitude: 13.405 };
    const result = await dispatcher.query("geo:query:resolve-zone", berlin, admin);

    expect(result).toEqual({ zone: "Europe/Berlin" });
    expect(calls).toEqual([{ latitude: 52.52, longitude: 13.405 }]);
  });
});

function createMockIdempotencyGuard(): IdempotencyGuard {
  const results = new Map<string, string>();
  const pendingTokens = new Map<string, string>();
  let nextToken = 0;
  // Mirrors the real guard's CAS: only the run still holding the token may settle it.
  const settle = (key: string, token: string) => {
    if (pendingTokens.get(key) !== token) return false;
    return pendingTokens.delete(key);
  };

  return {
    // The mock's pending tokens never expire, so there is no lock to renew.
    keepPendingAlive: () => () => undefined,
    async check(tenantId: string, userId: string, requestId: string) {
      const key = `${tenantId}:${userId}:${requestId}`;
      const cached = results.get(key);
      if (cached !== undefined) return { status: "cached" as const, result: cached };
      const token = `token-${nextToken++}`;
      pendingTokens.set(key, token);
      return { status: "acquired" as const, token };
    },
    async store(
      tenantId: string,
      userId: string,
      requestId: string,
      token: string,
      result: unknown,
    ) {
      const key = `${tenantId}:${userId}:${requestId}`;
      if (settle(key, token)) results.set(key, JSON.stringify(result));
    },
    async release(tenantId: string, userId: string, requestId: string, token: string) {
      settle(`${tenantId}:${userId}:${requestId}`, token);
    },
  };
}
