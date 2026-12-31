// runDevApp takes the same boot options as runProdApp: each one must change what the booted
// server mounts, answers or refuses.

import { afterEach, describe, expect, test } from "bun:test";
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  DELIVERY_UNSUBSCRIBE_PATH,
  signUnsubscribeToken,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  requireTemplateResolver,
  type TemplateResolverApi,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  configuredBlindIndexKey,
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import {
  access,
  createEntity,
  createTenantConfig,
  createTextField,
  defineFeature,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { createInMemorySearchAdapter } from "@cosmicdrift/kumiko-framework/search";
import { createEnvMasterKeyProvider } from "@cosmicdrift/kumiko-framework/secrets";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  outcomeOf,
  resetBlindIndexKeyForTests,
  resetEntityFieldEncryptionCacheForTests,
  resetPiiSubjectKmsForTests,
  userOfNewTenant,
  withEnvForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as jose from "jose";
import * as z from "zod";
import { composeRendererStack } from "../compose-stacks.ts";
import type { KumikoServerHandle } from "../create-kumiko-server.ts";
import { createDemoTasksFeature } from "../scaffold-demo-tasks.ts";
import { consoleOutput, devServers, get, probeFeature } from "./dev-server-stage.ts";

const { runDev, stopNow } = devServers();

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
  resetEntityFieldEncryptionCacheForTests();
});

const openQuery = {
  schema: z.object({}),
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
};

const gadgetFeature = defineFeature("gadget", (r) => {
  r.systemScope();
  r.toggleable({ default: true });
  r.queryHandler({ name: "ping", ...openQuery, handler: async () => ({ pong: true }) });
});

const encryptedFeature = defineFeature("dev-master-key-probe", (r) => {
  r.entity(
    createEntity({
      name: "note",
      table: "dev_master_key_probe_note",
      fields: {
        body: createTextField({ personal: false, reason: "test_fixture", encrypted: true }),
      },
    }),
  );
});

const PAGE_SIZE = "devcfg:config:page-size";
const pageSizeFeature = defineFeature("devcfg", (r) => {
  r.requires({ features: ["config"] });
  const rights = { read: access.all, write: access.all };
  r.config({
    keys: {
      pageSize: createTenantConfig("number", { env: "DEVCFG_PAGE_SIZE", default: 10, ...rights }),
    },
  });
  r.queryHandler({
    name: "read-page-size",
    ...openQuery,
    handler: async (_query, ctx) => ({ pageSize: await ctx.config?.(PAGE_SIZE) }),
  });
});

const admin = {
  email: "seed-admin@example.eu",
  password: "test password, not a real one 1",
  displayName: "Seed Admin",
  memberships: [
    {
      tenantId: testTenantId(42),
      tenantKey: "seed-admin",
      tenantName: "Seed Admin",
      roles: ["TenantAdmin"],
    },
  ],
};
const authFeatures = [probeFeature, ...composeRendererStack()];
const cookieDomain = "example.eu";

async function loginOf({ stack }: KumikoServerHandle): Promise<jose.JWTPayload> {
  const { email, password } = admin;
  const login = await stack.http.raw("POST", "/api/auth/login", { email, password });
  expect(login.status).toBe(200);
  return jose.decodeJwt((await login.json()).token);
}

describe("runDevApp refuses to boot", () => {
  const meili = { MEILI_URL: "http://127.0.0.1:1", MEILI_MASTER_KEY: "test-key" };
  const removedOption = { port: 0, effectiveFeatures: () => new Set<string>() };
  type Boot = NonNullable<Parameters<typeof runDev>[0]>;

  test.each<[string, Boot, RegExp]>([
    [
      "auth without JWT_SECRET, no development fallback",
      {
        auth: { admin, cookieDomain, allowedOrigins: ["https://example.eu"] },
        env: { JWT_SECRET: undefined },
      },
      /JWT_SECRET/,
    ],
    [
      "a cookieDomain without allowedOrigins",
      { features: authFeatures, auth: { admin, cookieDomain } },
      /allowedOrigins is empty/,
    ],
    [
      "an encrypted field without a master key",
      {
        features: [encryptedFeature],
        env: { KUMIKO_SECRETS_MASTER_KEY_V1: undefined },
        validateBootOptions: { env: {} },
      },
      /no usable master key/,
    ],
    [
      'kmsMode "required" without the KMS variables',
      { kmsMode: "required", env: { KUMIKO_PLATFORM_KEK_BASE64: undefined } },
      /kmsMode "required"/,
    ],
    ["the removed effectiveFeatures option", removedOption, /featureToggles: true/],
    [
      "billing without the tier engine, naming the missing feature",
      { billing: { stripe: { priceToTier: {} }, defaultTier: "free" } },
      /createTierEngineFeature/,
    ],
    [
      "a missing variable of envSchema",
      {
        envSchema: composeEnvSchema({
          features: [],
          extend: z.object({ DEV_BOOT_OPTIONS_REQUIRED: z.string() }),
        }),
      },
      /DEV_BOOT_OPTIONS_REQUIRED/,
    ],
    [
      "search meili-env without its variables",
      {
        search: { provider: "meili-env" },
        env: { MEILI_URL: undefined, MEILI_MASTER_KEY: undefined },
      },
      /missing: MEILI_URL, MEILI_MASTER_KEY/,
    ],
    [
      "search next to an own searchAdapter",
      {
        search: { provider: "meili-env" },
        extraContext: { searchAdapter: createInMemorySearchAdapter() },
        env: meili,
      },
      /\[runDevApp\] the search option and extraContext.searchAdapter/,
    ],
    [
      "an override of an unknown config key",
      {
        features: [createConfigFeature(), pageSizeFeature, ...authFeatures],
        auth: { admin },
        appOverrides: { "devcfg:config:nope": 1 },
      },
      /unknown config key/i,
    ],
  ])("%s", async (_name, options, message) => {
    await expect(runDev(options)).rejects.toThrow(message);
  });

  test("but takes the search adapter when its variables are set", async () => {
    const { stack } = await runDev({ search: { provider: "meili-env" }, env: meili });
    expect(stack.context.searchAdapter).toMatchObject({ search: expect.any(Function) });
    expect(stack.context.searchAdapter).not.toBe(stack.search);
  });

  test("but takes a master key provider of the app for encrypted fields", async () => {
    const { stack } = await runDev({
      features: [encryptedFeature],
      env: { KUMIKO_SECRETS_MASTER_KEY_V1: undefined },
      validateBootOptions: { env: {} },
      masterKey: createEnvMasterKeyProvider({
        env: {
          KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
          KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
        },
      }),
    });
    expect([...stack.registry.features.keys()]).toEqual(["dev-master-key-probe"]);
  });
});

describe("runDevApp with auth", () => {
  test.each([
    ["allowedOrigins", { allowedOrigins: ["https://app.example.eu"] }, "403 origin_not_allowed"],
    ["unsafeSkipOriginCheck", { unsafeSkipOriginCheck: true }, "200"],
  ])("%s decides whether a foreign origin gets in", async (_name, originRule, foreignOutcome) => {
    const server = await runDev({
      features: [gadgetFeature, ...authFeatures],
      auth: { admin, cookieDomain, ...originRule },
    });
    const token = await server.stack.jwt.sign(TestUsers.user);
    const askFrom = async (origin: string) =>
      outcomeOf(
        await get(server, "/api/query", {
          method: "POST",
          headers: {
            origin,
            "content-type": "application/json",
            cookie: `kumiko_auth=${token}; kumiko_csrf=csrf`,
            "x-csrf-token": "csrf",
          },
          body: JSON.stringify({ type: "gadget:query:ping", payload: {} }),
        }),
      );
    expect(await askFrom("https://app.example.eu")).toBe("200");
    expect(await askFrom("https://tenant.example.eu")).toBe(foreignOutcome);
  });

  // runProdApp aborts here; dev only warns.
  test("without the sessions feature it warns and still boots", async () => {
    const warnings = await consoleOutput("warn", async () => {
      const server = await runDev({ features: authFeatures, auth: { admin } });
      expect((await loginOf(server)).jti).toBeUndefined();
    });
    expect(warnings).toContain("sessionStore");
    expect(warnings).toContain("[runDevApp]");
  });

  test("with the sessions feature a login creates a session", async () => {
    const server = await runDev({
      features: [
        createAuthFoundationFeature(),
        createPersonalAccessTokensFeature({ scopes: {} }),
        createSessionsFeature(),
        ...composeRendererStack(),
      ],
      auth: { admin },
    });
    expect((await loginOf(server)).jti).toBeTypeOf("string");
  });

  test("an MCP server with OAuth sign-in starts and names the public address", async () => {
    const publicOrigin = "https://app.example.eu";
    const server = await runDev({
      features: [
        ...authFeatures,
        createAuthFoundationFeature(),
        createAuditFeature(),
        createPersonalAccessTokensFeature({ scopes: {}, kinds: ["mcp"] }),
        createAgentToolsFeature(),
        createMcpServerFeature({
          oauth: { authorizationServers: [publicOrigin], scopesSupported: [] },
        }),
      ],
      auth: { admin, publicOrigin },
    });
    const discovery = await get(server, "/.well-known/oauth-protected-resource/api/mcp");
    expect(await discovery.json()).toMatchObject({ resource: `${publicOrigin}/api/mcp` });
  });

  test("a seed acts as the seeded admin, who sees its rows after login", async () => {
    const seededAs: SessionUser[] = [];
    const server = await runDev({
      features: [createDemoTasksFeature(), ...composeRendererStack()],
      auth: { admin },
      seeds: [
        async ({ http }, context) => {
          if (context.admin === undefined) throw new Error("expected a seeded admin");
          seededAs.push(context.admin);
          const task = { title: "Welcome", status: "todo", priority: 1, isUrgent: false };
          await http.writeOk("tasks:write:task:create", task, context.admin);
        },
      ],
    });
    const { sub: id } = await loginOf(server);
    expect(seededAs).toMatchObject([{ id, tenantId: testTenantId(42) }]);

    const listed = await server.stack.http.queryOk<{ rows: { title: string }[] }>(
      "tasks:query:task:list",
      {},
      createTestUser({ ...seededAs[0] }),
    );
    expect(listed.rows.map(({ title }) => title)).toEqual(["Welcome"]);
  });

  test.each([
    ["the default of the key", {}, 10],
    ["the environment variable", { env: { DEVCFG_PAGE_SIZE: "25" } }, 25],
    [
      "appOverrides before the environment variable",
      { env: { DEVCFG_PAGE_SIZE: "25" }, appOverrides: { [PAGE_SIZE]: 50 } },
      50,
    ],
    // A resolver of the app hands its override through as it is.
    [
      "the app's own configResolver before the environment variable",
      {
        env: { DEVCFG_PAGE_SIZE: "25" },
        extraContext: {
          configResolver: createConfigResolver({ appOverrides: new Map([[PAGE_SIZE, "99"]]) }),
        },
      },
      "99",
    ],
  ])("ctx.config reads %s", async (_name, options, pageSize) => {
    const { stack } = await runDev({
      features: [createConfigFeature(), pageSizeFeature, ...authFeatures],
      auth: { admin },
      ...options,
    });
    expect(await stack.http.queryOk("devcfg:query:read-page-size", {}, userOfNewTenant())).toEqual({
      pageSize,
    });
  });
});

describe("runDevApp without auth", () => {
  test("labels the process itself, so a dev start does not ask for an instance id", async () => {
    const warnings = await consoleOutput("warn", () =>
      runDev({ env: { KUMIKO_INSTANCE_ID: undefined } }),
    );

    expect(warnings).not.toContain("KUMIKO_INSTANCE_ID");
  });

  test("mail and fileStorage mount their providers", async () => {
    const { stack } = await runDev({
      features: [
        createConfigFeature(),
        createTenantFeature(),
        createDeliveryFeature(),
        createFileFoundationFeature(),
      ],
      mail: { transport: "inmemory" },
      fileStorage: { provider: "inmemory" },
    });
    const mounted = [...stack.registry.features.keys()];
    expect(mounted).toContain("channel-email");
    expect(mounted).toContain("file-provider-inmemory");
  });

  test("seeds.run gets the booted stack and no admin", async () => {
    const seeded: unknown[] = [];
    const { stack } = await runDev({
      seeds: { run: [async (...parts) => void seeded.push(...parts)] },
    });
    expect(seeded).toHaveLength(2);
    expect(seeded[0]).toBe(stack);
    expect(seeded[1]).toHaveProperty("admin", undefined);
  });

  test("demoMode refuses writes and serves its notice", async () => {
    const server = await runDev({
      demoMode: { readOnly: true, notice: { text: { en: "Read-only demo" } } },
    });
    const write = await get(server, "/api/write", { method: "POST", body: "{}" });
    expect(await outcomeOf(write)).toBe("403 demo_read_only");
    expect((await get(server, "/demo-mode")).status).toBe(200);
  });

  test("a templateResolver of the app wins over the built-in one", async () => {
    const onlyItsIdentityMatters = async () => {
      throw new Error("not called");
    };
    const ofTheApp: TemplateResolverApi = {
      findExact: onlyItsIdentityMatters,
      resolveTemplate: onlyItsIdentityMatters,
      resolveLayout: onlyItsIdentityMatters,
    };
    const textCheckFeature = defineFeature("textcheck", (r) => {
      r.queryHandler({
        name: "whose",
        ...openQuery,
        handler: async (_query, ctx) => ({
          ofTheApp: requireTemplateResolver(ctx, "textcheck:query:whose") === ofTheApp,
        }),
      });
    });
    const { stack } = await runDev({
      features: [textCheckFeature],
      extraContext: { templateResolver: ofTheApp },
    });
    expect(await stack.http.queryOk("textcheck:query:whose", {}, TestUsers.user)).toEqual({
      ofTheApp: true,
    });
  });

  test("featureToggles: a feature switched off is off for every tenant", async () => {
    const { stack } = await runDev({
      features: [createConfigFeature(), gadgetFeature],
      featureToggles: true,
    });
    const members = [userOfNewTenant(["Member"]), userOfNewTenant(["Member"])];
    const pings = () =>
      Promise.all(
        members.map(async (member) =>
          outcomeOf(await stack.http.query("gadget:query:ping", {}, member)),
        ),
      );
    expect(await pings()).toEqual(["200", "200"]);

    const systemAdmin = createTestUser({ tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] });
    const off = { featureName: "gadget", enabled: false };
    await stack.http.writeOk("feature-toggles:write:set", off, systemAdmin);
    expect(await pings()).toEqual(["403 feature_disabled", "403 feature_disabled"]);
  });

  test.each([
    ["the environment variable", {}, "203.0.113.10"],
    ["the option before the variable", { trustedProxyHops: 0 }, "unknown"],
  ])("trusted proxy hops come from %s", async (_name, options, clientIp) => {
    const server = await runDev({
      env: { KUMIKO_TRUSTED_PROXY_HOPS: "1" },
      extraRoutes: [
        {
          method: "GET",
          path: "/client-ip-probe",
          entry: "anonymous",
          handler: async (c, deps) => c.json({ clientIp: deps.clientIp }),
        },
      ],
      ...options,
    });
    const headers = { "x-forwarded-for": "203.0.113.10" };
    const response = await get(server, "/client-ip-probe", { headers });
    expect(await response.json()).toEqual({ clientIp });
  });

  test("a signed unsubscribe link opens its page only with the unsubscribe option", async () => {
    const secret = "dev-unsubscribe-secret-at-least-32-chars";
    const token = await signUnsubscribeToken(
      {
        userId: "u-1",
        tenantId: testTenantId(1),
        notificationType: "shop:notify:news",
        channel: "email",
      },
      secret,
    );
    const link = `${DELIVERY_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`;
    const env = { APP_BASE_URL: "http://localhost:3000" };

    const offered = await get(await runDev({ unsubscribe: { secret }, env }), link);
    expect(offered.status).toBe(200);
    expect(await offered.text()).toContain(
      `<form method="post" action="${DELIVERY_UNSUBSCRIBE_PATH}">`,
    );

    const missing = await get(await runDev(), link);
    expect(missing.status).not.toBe(200);
    expect(await missing.text()).not.toContain(`action="${DELIVERY_UNSUBSCRIBE_PATH}"`);
  });
});

describe("runDevApp encrypts personal data", () => {
  // A named dev database outlives the keys, so it would switch the encryption off.
  withEnvForEachTest({ KUMIKO_DEV_DB_NAME: undefined });

  test("with keys in memory that exist only while it runs", async () => {
    const server = await runDev();
    expect(configuredPiiSubjectKms()).toMatchObject({ capabilities: { mode: "local-key" } });
    expect(configuredBlindIndexKey()).not.toBeUndefined();

    await stopNow(server);
    expect(configuredPiiSubjectKms()).toBeUndefined();
    expect(configuredBlindIndexKey()).toBeUndefined();
  });

  test.each([
    ["kms: false", { kms: false }],
    ["a plaintext reason", { kmsMode: { plaintextReason: "test: boot options, not crypto" } }],
  ] as const)("but not with %s", async (_name, options) => {
    await runDev(options);
    expect(configuredPiiSubjectKms()).toBeUndefined();
    expect(configuredBlindIndexKey()).toBeUndefined();
  });

  test("and leaves keys alone that were set after the boot", async () => {
    const server = await runDev();
    const ofTheBoot = configuredPiiSubjectKms();
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    const replacement = configuredPiiSubjectKms();
    expect(replacement).not.toBe(ofTheBoot);
    await stopNow(server);
    expect(configuredPiiSubjectKms()).toBe(replacement);
  });
});
