// Declarative boot options of runProdApp, and the configurations it refuses to boot. Real
// Postgres + Redis.

import { describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import {
  createSessionsFeature,
  userSessionEntity,
} from "@cosmicdrift/kumiko-bundled-features/sessions";
import {
  createTemplateResolverFeature,
  templateResourceEntity,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { tenantEntity, tenantMembershipsTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userEntity, userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import type { KmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { AUTH_COOKIE_BASE, sessionCookieName } from "@cosmicdrift/kumiko-types/session-cookies";
import type { ProdAppHandle, RunProdAppOptions } from "../run-prod-app.ts";
import {
  bootSuite,
  call,
  get,
  pendingMigrationFiles,
  TENANT_ID,
  widgetEntity,
  widgetFeature,
} from "./boot-stage.ts";

const suite = bootSuite({
  entities: [widgetEntity, userEntity, userSessionEntity, tenantEntity, templateResourceEntity],
  tables: { tenantMembershipsTable },
});

type Options = Partial<RunProdAppOptions>;

const boot = (options: Options = {}) => suite.bootProd({ features: [widgetFeature], ...options });

const allowedOrigins = ["https://app.example.eu"];
const sessionFeatures = () => [
  createAuthFoundationFeature(),
  createPersonalAccessTokensFeature({ scopes: {} }),
  createSessionsFeature(),
];
const authBoot = (options: Options, env: Record<string, string> = {}) =>
  suite.bootProd({
    features: sessionFeatures(),
    auth: { allowedOrigins },
    kmsMode: { plaintextReason: "test: boot-options focus, not crypto" },
    env,
    ...options,
  });

const admin = {
  email: "admin@example.eu",
  password: "test-test-test-test",
  displayName: "Admin",
  memberships: [],
};
const cookieDomainAuth = { admin, cookieDomain: "example.eu", allowedOrigins };
const allowPlaintextPii = "test: boot gates, not crypto";

const gatePiiFeature = defineFeature("gate-pii", (r) => {
  r.entity(
    createEntity({
      name: "gate-person",
      table: "read_gate_persons",
      fields: { email: createTextField({ required: true, personal: "self", find: "none" }) },
    }),
  );
});

const unhealthyKms: KmsAdapter = {
  capabilities: { mode: "local-key" },
  createKey: async () => {},
  getKey: async () => {
    throw new Error("unreachable");
  },
  eraseKey: async () => {},
  health: async () => ({ ok: false, latencyMs: 3 }),
};

describe("boot gates", () => {
  test.each<[string, Options, RegExp]>([
    [
      "a cookieDomain without allowedOrigins",
      {
        features: sessionFeatures(),
        auth: { admin, cookieDomain: "example.eu" },
        allowPlaintextPii,
      },
      /allowedOrigins is empty/,
    ],
    [
      "a retired cookie domain that is still the current one",
      {
        features: sessionFeatures(),
        auth: { ...cookieDomainAuth, retiredCookieDomains: ["example.eu"] },
        allowPlaintextPii,
      },
      /retiredCookieDomains entry "example.eu" equals cookieDomain/,
    ],
    [
      "auth without the sessions feature",
      { auth: cookieDomainAuth, allowPlaintextPii },
      /BOOT ABORTED.*sessionStore/,
    ],
    ["an unhealthy kms", { kms: unhealthyKms }, /KMS health check failed/],
    [
      "PII entities without a kms",
      { features: [gatePiiFeature] },
      /BOOT ABORTED.*PLAINTEXT.*allowPlaintextPii/s,
    ],
  ])("abort on %s", async (_name, options, message) => {
    await expect(boot(options)).rejects.toThrow(message);
  });

  test("abort on a pending migration", async () => {
    const dir = await suite.tempDir(pendingMigrationFiles);

    await expect(boot({ migrations: { dir } })).rejects.toThrow(/Schema drift detected/);
  });

  test.each<[string, Options]>([
    [
      "auth with sessions, cookieDomain and allowedOrigins",
      {
        features: [
          ...sessionFeatures(),
          createTemplateResolverFeature(),
          createRendererFoundationFeature(),
          createRendererMailHtmlFeature(),
        ],
        auth: cookieDomainAuth,
        allowPlaintextPii,
      },
    ],
    ["PII entities under allowPlaintextPii", { features: [gatePiiFeature], allowPlaintextPii }],
  ])("let %s through", async (_name, options) => {
    expect((await get(await boot(options), "/health")).status).toBe(200);
  });
});

describe("demoMode", () => {
  const refused = async (response: Response) => {
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "demo_read_only" } });
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  };

  test("blocks writes and WebSocket upgrades, serves the notice, lets queries pass", async () => {
    const app = await authBoot({
      demoMode: { readOnly: true, notice: { text: { en: "Read-only demo" } } },
    });

    await refused(await get(app, "/api/write", { method: "POST", body: "{}" }));
    // An upgrade would bypass the read-only gate.
    await refused(
      await app.webSocketUpgradeFetch(
        new Request("http://test/api/ws/anything", { headers: { upgrade: "websocket" } }),
        { server: { upgrade: () => false } },
      ),
    );
    const notice = await get(app, "/demo-mode");
    expect(notice.status).toBe(200);
    expect(await notice.json()).toEqual({
      readOnly: true,
      notice: { text: { en: "Read-only demo" }, accounts: [] },
    });
    const query = await get(app, "/api/query", { method: "POST", body: "{}" });
    expect(query.status).not.toBe(403);
  });
});

test("seed shortcuts create the demo tenant and the sysadmin from the env, once", async () => {
  const demoTenantId = "00000000-0000-4000-8000-000000000310";
  const email = "sysadmin@boot-options.example";
  const seeds = { demoTenant: { key: "demo", name: "Demo" }, sysadminFromEnv: true } as const;
  const env = {
    DEMO_TENANT_ID: demoTenantId,
    DEMO_SYSADMIN_EMAIL: email,
    DEMO_SYSADMIN_PASSWORD: "sysadmin-password-1234",
  };

  await suite.stopNow(await authBoot({ seeds }, env));
  await authBoot({ seeds }, env);

  const users = await selectMany<{ roles: unknown }>(suite.db, userTable, { email });
  expect(users).toHaveLength(1);
  expect(JSON.stringify(users[0]?.roles)).toContain("SystemAdmin");
  const memberships = await selectMany<{ tenantId: string }>(suite.db, tenantMembershipsTable);
  expect(memberships.map((row) => row.tenantId)).toContain(demoTenantId);
});

describe("process signals", () => {
  const listeners = () => ({
    term: process.listenerCount("SIGTERM"),
    int: process.listenerCount("SIGINT"),
  });

  test("listen() installs one handler each, stop() removes them", async () => {
    const before = listeners();
    const app = await authBoot({});
    await app.listen(0);
    expect(listeners()).toEqual({ term: before.term + 1, int: before.int + 1 });

    await suite.stopNow(app);
    expect(listeners()).toEqual(before);
  });

  test("signals: false leaves them alone", async () => {
    const before = listeners();
    const app = await authBoot({ signals: false });
    await app.listen(0);

    expect(listeners()).toEqual(before);
  });
});

test.each<[string, Options, boolean]>([
  ["are __Host- cookies by default", {}, true],
  ["keep the plain name", { auth: { allowedOrigins, secureCookies: false } }, false],
])("session cookies %s", async (_name, options, clearsHostCookie) => {
  const app = await authBoot(options);
  const hostCookie = sessionCookieName(AUTH_COOKIE_BASE, { secure: true });

  // A duplicate cookie is cleared, but only under the name the app writes itself.
  const response = await get(app, "/api/schema", {
    headers: { Cookie: `${hostCookie}=a; ${hostCookie}=b` },
  });

  const cleared = response.headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith(`${hostCookie}=`));
  expect(cleared.some((cookie) => /Max-Age=0/i.test(cookie))).toBe(clearsHostCookie);
  if (!clearsHostCookie) expect(cleared).toEqual([]);
});

// The buckets live in Redis for 60 s, keyed by the client IP: a fresh one per test, and
// trustedProxyHops so that it counts. Without a socket every call would share "unknown".
describe("rate limits", () => {
  const visitor = () => `203.0.113.${crypto.randomUUID()}`;
  const requestsTo = (app: ProdAppHandle, path: string) => {
    const ip = visitor();
    return async () => (await get(app, path, { headers: { "x-forwarded-for": ip } })).status;
  };

  test("the option reaches the middleware in front of a handler", async () => {
    const app = await boot({
      rateLimit: { global: { limit: 1, windowSeconds: 60 } },
      anonymousAccess: { defaultTenantId: TENANT_ID },
      trustedProxyHops: 1,
    });
    const from = { "x-forwarded-for": visitor() };
    const ping = () => call(app, "query", "prod-probe:query:ping", {}, "anonymous", from);

    expect((await ping()).status).toBe(200);
    expect((await ping()).status).toBe(429);
  });

  test("the default L1 bucket of 600 per minute runs dry", async () => {
    const hit = requestsTo(await boot({ trustedProxyHops: 1 }), "/api/no-such-route");

    // Token bucket: the burst may only exceed 600 by what refilled while it ran.
    const startedAt = performance.now();
    const statuses = await Promise.all(Array.from({ length: 700 }, () => hit()));
    const elapsedSeconds = (performance.now() - startedAt) / 1000;

    const allowed = statuses.filter((status) => status !== 429).length;
    expect(allowed).toBeGreaterThanOrEqual(600);
    expect(allowed).toBeLessThanOrEqual(600 + Math.ceil(elapsedSeconds * 10) + 1);
    expect(statuses).toContain(429);
  });

  test.each<[string, Options, string, number]>([
    ["the 31st auth request of a minute", {}, "/api/auth/no-such-route", 30],
    [
      "the sixth request under a partial global override",
      { rateLimit: { global: { limit: 5 } } },
      "/api/no-such-route",
      5,
    ],
  ])("%s is answered 429", async (_name, options, path, allowed) => {
    const hit = requestsTo(await boot({ trustedProxyHops: 1, ...options }), path);

    for (let i = 0; i < allowed; i++) expect(await hit()).not.toBe(429);
    expect(await hit()).toBe(429);
  });

  test("rateLimit: false never answers 429", async () => {
    const app = await boot({ trustedProxyHops: 1, rateLimit: false });
    const hit = requestsTo(app, "/api/auth/no-such-route");

    for (let i = 0; i < 650; i++) expect(await hit()).not.toBe(429);
  });
});
