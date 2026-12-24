// What buildServer refuses to boot with, what it boots with, and what it only warns about.

import { describe, expect, spyOn, test } from "bun:test";
import {
  consoleCallsMentioning,
  withEnv,
  withEnvForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEntity,
  createFileField,
  createRegistry,
  createTextField,
  defineFeature,
  EXT_PRINCIPAL_STATUS,
  EXT_TENANT_LIFECYCLE_STATUS,
} from "../../engine/index.ts";
import { SEED_MODE_ENV } from "../../event-store/seed-clock.ts";
import { createInMemorySearchAdapter } from "../../search/index.ts";
import { buildServer } from "../server.ts";
import { createSseBroker } from "../sse-broker.ts";
import { TEST_JWT_SECRET } from "./auth-stage.ts";

type Features = Parameters<typeof createRegistry>[0];
type ServerOptions = Partial<Parameters<typeof buildServer>[0]>;

const boot = (features: Features, options: ServerOptions = {}) =>
  buildServer({
    registry: createRegistry(features),
    context: {},
    jwtSecret: TEST_JWT_SECRET,
    ...options,
  });

/** The boot warnings that contain `fragment`; other warnings of the same boot do not count. */
function bootWarnings(fragment: string, features: Features, options?: ServerOptions): string[] {
  using warn = spyOn(console, "warn").mockImplementation(() => {});
  boot(features, options);
  return consoleCallsMentioning(warn, fragment).map(([text]) => String(text));
}

const text = { personal: false, reason: "test_fixture" } as const;

const fileField = defineFeature("needs-files", (r) => {
  r.entity(
    createEntity({
      name: "doc",
      table: "boot_guard_docs",
      fields: { title: createTextField(text), attachment: createFileField() },
    }),
  );
});

const payloadLimitedWrite = defineFeature("payload-limited", (r) => {
  r.writeHandler({
    name: "request",
    schema: z.object({ email: z.string() }),
    handler: async () => ({ isSuccess: true, data: {} }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 10, windowSeconds: 60 },
    additionalRateLimits: [{ per: { payloadField: "email" }, limit: 3, windowSeconds: 86400 }],
  });
});

const payloadLimitedQuery = defineFeature("query-limited", (r) => {
  r.queryHandler({
    name: "lookup",
    schema: z.object({ caseId: z.string() }),
    handler: async () => ({}),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 10, windowSeconds: 60 },
    additionalRateLimits: [
      { per: { payloadField: "caseId" }, scope: "ip", limit: 3, windowSeconds: 86400 },
    ],
  });
});

const decision = {
  allowed: true,
  limit: 1,
  remaining: 1,
  retryAfterSeconds: 0,
  windowSeconds: 60,
  resetAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
};
const rateLimit = {
  enforce: async () => decision,
  enforceAll: async (requests: readonly unknown[]) => requests.map(() => decision),
  check: async () => decision,
  peek: async () => decision,
};

// Short handler names become `<feature>:query:<name>`, so this feature has to be named "tenant".
const memberships = defineFeature("tenant", (r) => {
  r.queryHandler({
    name: "memberships",
    schema: z.object({ userId: z.string() }),
    handler: async () => [],
    access: { roles: ["all"] },
  });
});
const auth = { membershipQuery: "tenant:query:memberships" };

const principalStatus = {
  resolveStatus: async () => "active" as const,
  resolveProfile: async () => ({ globalRoles: [] }),
};
const principalProvider = defineFeature("principal", (r) => {
  r.extendsRegistrar(EXT_PRINCIPAL_STATUS, {});
  r.applyExtension({ name: EXT_PRINCIPAL_STATUS, entity: "principal", ...principalStatus });
});
const secondPrincipalProvider = defineFeature("principal-2", (r) => {
  r.applyExtension({ name: EXT_PRINCIPAL_STATUS, entity: "principal-2", ...principalStatus });
});

const lifecycleStatus = { resolveStatus: async () => null };
const lifecycleProvider = defineFeature("lifecycle", (r) => {
  r.extendsRegistrar(EXT_TENANT_LIFECYCLE_STATUS, {});
  r.applyExtension({ name: EXT_TENANT_LIFECYCLE_STATUS, entity: "lifecycle", ...lifecycleStatus });
});
const secondLifecycleProvider = defineFeature("lifecycle-2", (r) => {
  r.applyExtension({
    name: EXT_TENANT_LIFECYCLE_STATUS,
    entity: "lifecycle-2",
    ...lifecycleStatus,
  });
});

const _fileProviderResolver = async (): Promise<never> => {
  throw new Error("provider resolution is not exercised at boot");
};

describe("buildServer refuses to boot", () => {
  test.each<[string, Features, ServerOptions, RegExp]>([
    ["a file field without a provider", [fileField], {}, /no file-storage provider is mounted/],
    [
      "a global rate limit without a resolver",
      [],
      { rateLimit: { global: { limit: 100, windowSeconds: 60 } } },
      /rateLimit middleware requested but no resolver available/,
    ],
    [
      "a payload limit on a write handler without a resolver",
      [payloadLimitedWrite],
      {},
      /payload-limited:write:request/,
    ],
    [
      "a payload limit on a query handler without a resolver",
      [payloadLimitedQuery],
      {},
      /query-limited:query:lookup/,
    ],
    [
      "a registered membershipQuery without a principalStatus provider",
      [memberships],
      { auth },
      /no feature provides the "principalStatus" contract/,
    ],
    [
      "two principalStatus providers",
      [memberships, principalProvider, secondPrincipalProvider],
      { auth },
      /2 features provide the "principalStatus" contract/,
    ],
    [
      "a tenant lifecycle provider without context.db",
      [lifecycleProvider],
      {},
      /tenantLifecycleStatus provider is mounted .* but context\.db is missing/,
    ],
    [
      "two tenant lifecycle providers",
      [lifecycleProvider, secondLifecycleProvider],
      {},
      /multiple "tenantLifecycleStatus" providers registered/,
    ],
    [
      "a file provider resolver without context.db",
      [],
      { context: { _fileProviderResolver } },
      /file routes require db in context/,
    ],
  ])("%s", (_case, features, options, message) => {
    expect(() => boot(features, options)).toThrow(message);
  });
});

describe("buildServer boots", () => {
  test.each<[string, Features, ServerOptions]>([
    ["a payload limit with a resolver", [payloadLimitedWrite], { context: { rateLimit } }],
    ["one principalStatus provider", [memberships, principalProvider], { auth }],
    ["a membershipQuery whose handler is not registered at all", [], { auth }],
    ["no tenant lifecycle provider", [], {}],
  ])("%s", (_case, features, options) => {
    expect(() => boot(features, options)).not.toThrow();
  });

  test("a feature's PUT httpRoute reaches the declared handler", async () => {
    const putRoute = defineFeature("put-route", (r) => {
      r.httpRoute({
        method: "PUT",
        path: "/resource/42",
        anonymous: true,
        handler: (c) => c.json({ method: "PUT", ok: true }),
      });
    });

    const res = await boot([putRoute]).app.request("/resource/42", { method: "PUT" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ method: "PUT", ok: true });
  });
});

function searchable(entity: string, options: { field: boolean; screen?: false }) {
  return defineFeature("search-probe", (r) => {
    r.entity(
      createEntity({
        name: entity,
        table: "boot_guard_search",
        fields: { title: createTextField({ ...text, searchable: options.field }) },
      }),
    );
    r.screen({
      id: `${entity}-list`,
      type: "entityList",
      entity,
      columns: ["title"],
      searchable: options.screen,
    });
  });
}

const act = { schema: z.object({}), access: { roles: ["anonymous"] } };
const limitedWrite = (per: "ip" | "tenant") =>
  defineFeature("limited", (r) => {
    r.writeHandler({
      name: "act",
      ...act,
      handler: async () => ({ isSuccess: true, data: {} }),
      rateLimit: { per, limit: 10, windowSeconds: 60 },
    });
  });
const limitedQuery = defineFeature("limited", (r) => {
  r.queryHandler({
    name: "look",
    ...act,
    handler: async () => ({}),
    rateLimit: { per: "user+handler", limit: 10, windowSeconds: 60 },
  });
});

const systemScoped = defineFeature("sys-scoped-probe", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    handler: async () => [],
    access: { roles: ["SystemAdmin"] },
  });
});

const FANOUT = "cross-replica fanout disabled";
const SEARCH = "SearchAdapter is wired";
const SYSTEM_SCOPE = "r.systemScope() features";
const RANDOM_ID = "generated a random UUID";
const METRICS_OFF = "/metrics is off";

describe("buildServer warns at boot", () => {
  withEnvForEachTest({ REDIS_URL: undefined, KUMIKO_INSTANCE_ID: undefined });

  test.each<[string, string, Features, string[]]>([
    ["no REDIS_URL and no broker", FANOUT, [], ["REDIS_URL is not set"]],
    ["a searchable list", SEARCH, [searchable("note", { field: true })], ["note"]],
    [
      "a tenant limit on a write handler",
      "tenant/user",
      [limitedWrite("tenant")],
      ["limited:write:act", "500", "context.rateLimit"],
    ],
    ["a user limit on a query handler", "tenant/user", [limitedQuery], ["limited:query:look"]],
    [
      "a system-scoped feature without a resolver",
      SYSTEM_SCOPE,
      [systemScoped],
      ["sys-scoped-probe"],
    ],
    ["no instance id from options or environment", RANDOM_ID, [], []],
  ])("%s", (_case, fragment, features, named) => {
    const warnings = bootWarnings(fragment, features);

    expect(warnings).toHaveLength(1);
    for (const part of named) expect(warnings[0]).toContain(part);
  });

  // The screen that opts out of search shows no search box, whatever fields its entity has.
  test.each<[string, string, Features, ServerOptions]>([
    ["an injected SSE broker", FANOUT, [], { sseBroker: createSseBroker() }],
    [
      "a searchable list with an adapter",
      SEARCH,
      [searchable("note", { field: true })],
      { context: { searchAdapter: createInMemorySearchAdapter() } },
    ],
    ["a list without a searchable field", SEARCH, [searchable("note", { field: false })], {}],
    [
      "a searchable field on a screen with searchable: false",
      SEARCH,
      [searchable("download-attempt", { field: true, screen: false })],
      {},
    ],
    ["an ip limit (tenant/user text)", "tenant/user", [limitedWrite("ip")], {}],
    ["an ip limit (non-ip text)", "non-ip", [limitedWrite("ip")], {}],
    ["no system-scoped feature", SYSTEM_SCOPE, [], {}],
    ["an explicit instance id", RANDOM_ID, [], { instanceId: "pod-a" }],
  ])("stays silent: %s", (_case, fragment, features, options) => {
    expect(bootWarnings(fragment, features, options)).toEqual([]);
  });

  test("production without metrics warns, with metrics it stays silent", async () => {
    const metrics = { token: "test-metrics-token-not-real-0123456789" };
    const production = { NODE_ENV: "production", [SEED_MODE_ENV]: undefined };

    const [off, on] = await withEnv(production, () => [
      bootWarnings(METRICS_OFF, []),
      bootWarnings(METRICS_OFF, [], { metrics }),
    ]);

    expect(off).toHaveLength(1);
    expect(on).toEqual([]);
  });
});
