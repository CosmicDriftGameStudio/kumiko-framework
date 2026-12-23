import { beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { asRawClient, seedConfigValues, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSeed,
  createSystemConfig,
  createSystemSeed,
  createTenantConfig,
  createUserConfig,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  expectErrorIncludes,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateAppOverrides } from "../app-overrides.ts";
import {
  createConfigAccessor,
  createConfigAccessorFactory,
  createConfigFeature,
} from "../feature.ts";
import { type ConfigResolver, createConfigResolver } from "../resolver.ts";
import { configValueEntity, configValuesTable } from "../table.ts";
import { ConfigHandlers, ConfigQueries } from "../web/constants.ts";

// --- Setup ---
let resolver: ConfigResolver;

const systemAdmin = TestUsers.systemAdmin;
const tenantAdmin = createTestUser({ id: 2 });
const billingUser = createTestUser({ id: 3, roles: ["Billing"] });
const normalUser = createTestUser({ id: 4, roles: ["User"] });
const otherTenantAdmin = createTestUser({
  id: 5,
  tenantId: "00000000-0000-4000-8000-000000000002",
});

// --- Features that register config keys (based on 6 real scenarios) ---

// Scenario 1: System URL — one value for the whole system
// Scenario 2: Mail server — system default + tenant override
const appFeature = defineFeature("app", (r) => {
  r.requires({ features: ["config"] });

  r.config({
    keys: {
      // Scenario 1: system-only URL
      serviceUrl: createSystemConfig("text", {
        default: "https://default.example.com",
        write: access.systemAdmin,
      }),
      // Scenario 2: mail server with system default + tenant override
      mailServer: createTenantConfig("text", {
        default: "smtp.default.com",
        write: access.roles("SystemAdmin", "Admin"),
        read: access.admin,
      }),
    },
  });
});

// Scenario 3: Tenant mail signature — admin can change
// Scenario 4: Tenant invoice pattern — billing can change
const invoicingFeature = defineFeature("invoicing", (r) => {
  r.requires({ features: ["config"] });

  r.config({
    keys: {
      // Scenario 3
      mailSignature: createTenantConfig("text", {
        default: "Best regards",
        write: access.roles("Admin"),
      }),
      // Scenario 4
      invoicePattern: createTenantConfig("text", {
        default: "INV-{year}-{number}",
        write: access.roles("Billing"),
        read: access.roles("Admin", "Billing"),
      }),
    },
  });
});

// Scenario 5: User push notification setting. Setup-return becomes
// `notificationsFeature.exports` (defineFeature generic) — that's how the
// probe handler below reaches the typed handle without module-capture.
const notificationsFeature = defineFeature("notifications", (r) => {
  r.requires({ features: ["config"] });
  return r.config({
    keys: {
      pushEnabled: createUserConfig("boolean", { default: true }),
    },
  });
});

// Scenario 6: Feature setting per tenant
const ordersFeature = defineFeature("orders", (r) => {
  r.requires({ features: ["config"] });
  return r.config({
    keys: {
      maxOrderCount: createTenantConfig("number", { default: 100, write: access.roles("Admin") }),
      // No default and never set: resetting it must be a no-op.
      unsetQuota: createTenantConfig("number", { write: access.roles("Admin") }),
      // Scenario 7: numeric key with bounds — reject-path for out-of-range values.
      maxUploadSizeMB: createTenantConfig("number", {
        default: 10,
        bounds: { min: 1, max: 1000 },
        write: access.roles("Admin"),
      }),
      // Scenario 9: computed key — simulates plan-based quota. Fake-lookup
      // by tenantId suffix so the test stays hermetic. In a real app,
      // computed would `ctx.db.select()...` a subscription table.
      planBasedQuotaGB: createTenantConfig("number", {
        default: 1,
        write: access.roles("Admin"),
        computed: async ({ tenantId }) => {
          // Tenant 2 = "Pro" plan, everyone else gets basic.
          if (tenantId.endsWith("0000000002")) return 500;
          return 50;
        },
      }),
    },
  });
});

// r.config() shorthand — single-key sibling of r.config({keys}), same
// wiring end-to-end (registry → resolver → ctx.config). No seeds needed here.
const configKeyDemoFeature = defineFeature("configkeydemo", (r) => {
  r.requires({ features: ["config"] });
  const betaEnabled = r.config({
    keys: {
      betaEnabled: createTenantConfig("boolean", { default: false, write: access.roles("Admin") }),
    },
  }).betaEnabled;
  return { betaEnabled };
});

// Probe feature: a real writeHandler reads two configs through ctx.config
// so the dispatcher-wiring path is exercised end-to-end (not just the
// factory in isolation). Captures the resolved values for the test to assert.
const probe: {
  orders: number | undefined;
  push: boolean | undefined;
  betaEnabled: boolean | undefined;
} = {
  orders: undefined,
  push: undefined,
  betaEnabled: undefined,
};
const probeFeature = defineFeature("probe", (r) => {
  r.requires({ features: ["config"] });
  r.requires({ features: ["orders"] });
  r.requires({ features: ["notifications"] });
  r.requires({ features: ["configkeydemo"] });

  r.writeHandler({
    name: "read-config",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      if (!ctx.config) throw new Error("ctx.config not wired — configAccessorFactory missing");
      probe.orders = await ctx.config(ordersFeature.exports.maxOrderCount);
      probe.push = await ctx.config(notificationsFeature.exports.pushEnabled);
      probe.betaEnabled = await ctx.config(configKeyDemoFeature.exports.betaEnabled);
      return {
        isSuccess: true,
        data: { orders: probe.orders, push: probe.push, betaEnabled: probe.betaEnabled },
      };
    },
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
});

// Encrypted config key
const integrationFeature = defineFeature("integration", (r) => {
  r.requires({ features: ["config"] });

  r.config({
    keys: {
      apiSecret: createTenantConfig("text", {
        write: access.systemAdmin,
        read: access.systemAdmin,
        encrypted: true,
      }),
      // Dedicated key for the lifecycle-event tests below. Kept in its own
      // key so `.created` / `.updated` assertions don't race with earlier
      // scenarios that mutate shared keys (max-order-count etc.).
      lifecycleProbe: createTenantConfig("text", {
        default: "initial",
        write: access.roles("Admin"),
      }),
      // Privileged + encrypted system keys must be SET-able by a human SystemAdmin (the derived Stripe screen surfaces both).
      billingLive: createSystemConfig("boolean", {
        default: false,
        write: access.privileged,
        read: access.admin,
      }),
      systemSecret: createSystemConfig("text", {
        write: access.systemAdmin,
        read: access.systemAdmin,
        encrypted: true,
      }),
    },
  });
});

const configFeature = createConfigFeature();

// Pattern-validated text key (managed-cms core change): set.write runs
// keyDef.pattern as a hard-reject gate, same posture as bounds. The regex
// allows empty (clear) | a CSS hex color.
const patternFeature = defineFeature("patterned", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      hexColor: createTenantConfig("text", {
        default: "",
        write: access.roles("Admin"),
        pattern: { regex: "^$|^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$" },
      }),
    },
  });
});

const tenantsSeenByValidator: string[][] = [];
const validatorCalls: Array<{ value: string; ctx: Record<string, unknown> }> = [];
const validatedFeature = defineFeature("validated", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      endpoint: createTenantConfig("text", {
        default: "",
        write: access.roles("Admin"),
        validate: async (value, { db: _db, readCascade: _readCascade, ...ctx }) => {
          await Promise.resolve();
          validatorCalls.push({ value, ctx });
          if (value === "boom") throw new Error("validator_crashed");
          if (new URL(value).hostname === "localhost") {
            throw new UnprocessableError("test_endpoint_not_public", {
              i18nKey: "validated.errors.notPublic",
              details: { key: "endpoint" },
            });
          }
        },
      }),
      probe: createTenantConfig("text", {
        default: "",
        write: access.roles("Admin"),
        validate: async (_value, { db: validatorDb }) => {
          const rows = await validatorDb.selectMany<{ tenantId: string }>(configValuesTable);
          tenantsSeenByValidator.push([...new Set(rows.map((row) => row.tenantId))]);
        },
      }),
      fresh: createTenantConfig("text", {
        default: "",
        write: access.roles("Admin"),
        validate: async (value) => {
          if (new URL(value).hostname === "localhost") {
            throw new UnprocessableError("test_endpoint_not_public", {
              i18nKey: "validated.errors.notPublic",
            });
          }
        },
      }),
    },
  });
});

// Scenario 11: Config seeding — feature with deploy-time defaults
const seedFeature = defineFeature("seeddemo", (r) => {
  r.requires({ features: ["config"] });
  return r.config({
    keys: {
      themeColor: createTenantConfig("text", { default: "blue" }),
      maintenanceMode: createSystemConfig("boolean", { default: false }),
    },
    seeds: {
      themeColor: createSeed({ value: "dark" }),
      maintenanceMode: createSystemSeed({ value: true }),
    },
  });
});

// Readiness-Scenario: required keys — feature is unusable until the tenant
// sets real values (mirrors mail-transport-smtp / file-provider-s3).
const transportFeature = defineFeature("transport", (r) => {
  r.requires({ features: ["config"] });
  return r.config({
    keys: {
      smtpHost: createTenantConfig("text", {
        required: true,
        default: "",
        write: access.roles("Admin"),
        read: access.admin,
      }),
      apiUrl: createTenantConfig("text", {
        required: true,
        default: "",
        write: access.roles("Admin"),
      }),
      // Stays unset for the whole suite — read-access tests rely on it.
      webhookUrl: createTenantConfig("text", {
        required: true,
        default: "",
        write: access.roles("Admin"),
      }),
      timeout: createTenantConfig("number", {
        required: true,
        write: access.roles("Admin"),
      }),
    },
  });
});

const testEncryptionKey = randomBytes(32).toString("base64");

const stack = setupTestStackForSuite(() => {
  const encryption = createTestEnvelopeCipher(testEncryptionKey);
  resolver = createConfigResolver({ cipher: encryption });

  return {
    features: [
      configFeature,
      appFeature,
      invoicingFeature,
      notificationsFeature,
      ordersFeature,
      integrationFeature,
      configKeyDemoFeature,
      probeFeature,
      seedFeature,
      transportFeature,
      patternFeature,
      validatedFeature,
    ],
    // Wire `ctx.config()` for real handlers: pass the resolver-bound factory
    // so the dispatcher can mint a per-user accessor inside buildHandlerContext.
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configEncryption: encryption,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
  };
});
type User = ReturnType<typeof createTestUser>;
type ConfigScope = "system" | "tenant";
type Values = Record<string, { value: unknown; scope: string }>;

const TENANT_1 = "00000000-0000-4000-8000-000000000001";
const TENANT_2 = "00000000-0000-4000-8000-000000000002";

function set(key: string, value: unknown, user: User, scope?: ConfigScope) {
  return stack.http.writeOk(ConfigHandlers.set, { key, value, ...(scope && { scope }) }, user);
}

function setErr(key: string, value: unknown, user: User, scope?: ConfigScope) {
  return stack.http.writeErr(ConfigHandlers.set, { key, value, ...(scope && { scope }) }, user);
}

function reset(key: string, user: User, scope?: ConfigScope) {
  return stack.http.writeOk(ConfigHandlers.reset, { key, ...(scope && { scope }) }, user);
}

function accessorFor(tenantId: string, userId: string, from: ConfigResolver = resolver) {
  return createConfigAccessor(stack.registry, from, tenantId, userId, stack.db);
}

function keyDefOf(key: string) {
  const keyDef = stack.registry.getConfigKey(key);
  if (!keyDef) throw new Error("key missing");
  return keyDef;
}

function getFor(key: string, tenantId: string, userId: string, from: ConfigResolver = resolver) {
  return from.get(key, keyDefOf(key), tenantId, userId, stack.db);
}

function sourceFor(key: string, tenantId: string, userId: string, from = resolver) {
  return from.getWithSource(key, keyDefOf(key), tenantId, userId, stack.db);
}

function resolverWithOverrides(overrides: Parameters<typeof validateAppOverrides>[1]) {
  return createConfigResolver({ appOverrides: validateAppOverrides(stack.registry, overrides) });
}

function queryValues(user: User, payload: { keys?: string[] } = {}) {
  return stack.http.queryOk<Values>(ConfigQueries.values, payload, user);
}

// --- Scenario 1: System URL — einmal pro System ---

describe("scenario 1: system-scoped service URL", () => {
  const KEY = "app:config:service-url";
  const readUrl = () => accessorFor(tenantAdmin.tenantId, tenantAdmin.id)(KEY);

  test("returns default when no value is set", async () => {
    expect(await readUrl()).toBe("https://default.example.com");
  });

  test("SystemAdmin can set system-scoped value", async () => {
    await set(KEY, "https://custom.example.com", systemAdmin);

    expect(await readUrl()).toBe("https://custom.example.com");
  });

  test("tenant Admin cannot set system-scoped value", async () => {
    expectErrorIncludes(await setErr(KEY, "https://hacked.com", tenantAdmin), "access_denied");
  });
});

// Settings-Hub round-trip: a human SystemAdmin saves the system-scope keys
// the derived configEdit screen surfaces (privileged boolean + encrypted
// secret), then reads them back. Regression for the checkWriteAccess bug
// that rejected the operator on a `privileged` key with config.errors.systemOnly.
describe("Settings-Hub system-scope write by a human SystemAdmin", () => {
  const LIVE = "integration:config:billing-live";
  const SECRET = "integration:config:system-secret";
  const readSys = (key: string) => accessorFor(systemAdmin.tenantId, systemAdmin.id)(key);
  const save = (key: string, value: unknown) => set(key, value, systemAdmin, "system");

  test("saves a privileged boolean (billing-live) and reads it back", async () => {
    await save(LIVE, true);
    expect(await readSys(LIVE)).toBe(true);
  });

  test("saves an encrypted system secret (api-key) and reads it back decrypted", async () => {
    await save(SECRET, "sk_live_roundtrip");
    expect(await readSys(SECRET)).toBe("sk_live_roundtrip");
  });

  // Re-saving an existing value takes the executor.update path, not create; a stale version
  // only surfaced in prod, so several consecutive re-saves are needed.
  test("re-saving an existing plain config key (update path) does not version-conflict", async () => {
    for (const value of [false, true, false]) {
      await save(LIVE, value);
      expect(await readSys(LIVE)).toBe(value);
    }
  });

  test("re-saving an existing secrets-backed key (update path) does not version-conflict", async () => {
    for (const value of ["sk_live_v2", "sk_live_v3"]) {
      await save(SECRET, value);
      expect(await readSys(SECRET)).toBe(value);
    }
  });

  test("save survives a projection/stream version desync (the prod cut-over symptom)", async () => {
    // A read-row version that drifted from its stream version (row written outside the event
    // flow) used to version-conflict on every save.
    await save(LIVE, true);
    // Corrupt the projection version so it no longer matches the stream.
    await asRawClient(stack.db).unsafe(
      "UPDATE read_config_values SET version = version + 5 WHERE key = 'integration:config:billing-live'",
    );

    // The first save proves the lock is bypassed, the second that the projection resynced.
    for (const value of [false, true]) {
      await save(LIVE, value);
      expect(await readSys(LIVE)).toBe(value);
    }
  });

  test("a plain tenant Admin is denied the privileged key (not via system-only)", async () => {
    expectErrorIncludes(await setErr(LIVE, false, tenantAdmin, "system"), "access_denied");
  });

  // A system reset touches a SYSTEM_TENANT_ID row: passing that row tenant into
  // assertTenantMatch would fail every SystemAdmin reset with "tenant self-check failed".
  test("resets a system-scope key back to its declared default", async () => {
    await save(LIVE, true);
    expect(await readSys(LIVE)).toBe(true);

    await reset(LIVE, systemAdmin, "system");
    expect(await readSys(LIVE)).toBe(false);
  });
});

// --- Scenario 2: Mail Server — system default + tenant override ---

describe("scenario 2: tenant-scoped mail server with system fallback", () => {
  const KEY = "app:config:mail-server";
  const readT1 = () => accessorFor(TENANT_1, tenantAdmin.id)(KEY);
  const readT2 = () => accessorFor(TENANT_2, otherTenantAdmin.id)(KEY);

  test("returns declared default when nothing is set", async () => {
    expect(await accessorFor(tenantAdmin.tenantId, tenantAdmin.id)(KEY)).toBe("smtp.default.com");
  });

  test("SystemAdmin sets system-level value (acts as global default)", async () => {
    await set(KEY, "smtp.company.com", systemAdmin, "system");

    expect(await readT1()).toBe("smtp.company.com");
    expect(await readT2()).toBe("smtp.company.com");
  });

  test("tenant Admin overrides with tenant-level value", async () => {
    await set(KEY, "smtp.tenant1.com", tenantAdmin, "tenant");

    expect(await readT1()).toBe("smtp.tenant1.com");
    expect(await readT2()).toBe("smtp.company.com");
  });

  test("reset tenant value falls back to system value", async () => {
    await reset(KEY, tenantAdmin, "tenant");

    expect(await readT1()).toBe("smtp.company.com");
  });
});

// --- Scenario 3: Tenant mail signature — Admin can change ---

describe("scenario 3: tenant mail signature", () => {
  const KEY = "invoicing:config:mail-signature";

  test("Admin can set tenant-level signature", async () => {
    await set(KEY, "Mit freundlichen Grüßen, Firma ABC", tenantAdmin);

    expect(await accessorFor(TENANT_1, normalUser.id)(KEY)).toBe(
      "Mit freundlichen Grüßen, Firma ABC",
    );
  });

  test("normal User cannot change signature", async () => {
    expectErrorIncludes(await setErr(KEY, "Hacked signature", normalUser), "access_denied");
  });
});

// --- Scenario 4: Invoice pattern — Billing can change ---

describe("scenario 4: tenant invoice pattern (Billing role)", () => {
  const KEY = "invoicing:config:invoice-pattern";

  test("Billing user can set invoice pattern", async () => {
    await set(KEY, "RE-{year}/{number}", billingUser);

    expect(await accessorFor(TENANT_1, billingUser.id)(KEY)).toBe("RE-{year}/{number}");
  });

  test("Admin cannot change invoice pattern (only Billing)", async () => {
    expectErrorIncludes(await setErr(KEY, "ADM-{number}", tenantAdmin), "access_denied");
  });
});

// --- Scenario 5: User push notification setting ---

describe("scenario 5: user-scoped push notifications", () => {
  const KEY = "notifications:config:push-enabled";
  const readAs = (user: User) => accessorFor(TENANT_1, user.id)(KEY);

  test("default is true", async () => {
    expect(await readAs(normalUser)).toBe(true);
  });

  test("user can disable for themselves", async () => {
    await set(KEY, false, normalUser);

    expect(await readAs(normalUser)).toBe(false);
    expect(await readAs(tenantAdmin)).toBe(true);
  });

  test("tenant-level default overrides declared default", async () => {
    await set(KEY, false, tenantAdmin, "tenant");

    // A user without own value now sees the tenant default, one with own value keeps it.
    expect(await readAs(tenantAdmin)).toBe(false);
    expect(await readAs(normalUser)).toBe(false);
  });
});

// --- Scenario 6: Feature setting per tenant ---

describe("scenario 6: feature number setting per tenant", () => {
  const KEY = "orders:config:max-order-count";

  test("returns typed number default", async () => {
    const value = await accessorFor(TENANT_1, normalUser.id)(KEY);
    expect(value).toBe(100);
    expect(typeof value).toBe("number");
  });

  test("Admin sets number value, code can do > comparison", async () => {
    await set(KEY, 50, tenantAdmin);

    const maxOrders = await accessorFor(TENANT_1, normalUser.id)(KEY);

    expect(typeof maxOrders).toBe("number");
    expect((maxOrders as number) > 25).toBe(true);
    expect((maxOrders as number) > 75).toBe(false);
  });

  test("different tenants have different values", async () => {
    await set(KEY, 200, otherTenantAdmin);

    expect(await accessorFor(TENANT_1, normalUser.id)(KEY)).toBe(50);
    expect(await accessorFor(TENANT_2, otherTenantAdmin.id)(KEY)).toBe(200);
  });
});

// --- ctx.config() integration ---

describe("ctx.config() in handler context", () => {
  test("handler can read config via ctx.config()", async () => {
    const maxOrders = await accessorFor(TENANT_1, tenantAdmin.id)("orders:config:max-order-count");
    const currentOrders = 60;

    expect(typeof maxOrders).toBe("number");
    expect(maxOrders).toBe(50);
    expect(currentOrders > (maxOrders as number)).toBe(true);
  });

  test("handle from r.config() carries the qualified key the registry stores", () => {
    expect(ordersFeature.exports.maxOrderCount.name).toBe("orders:config:max-order-count");
    expect(notificationsFeature.exports.pushEnabled.name).toBe("notifications:config:push-enabled");
  });

  test("ctx.config(handle) is wired through the dispatcher into real handlers", async () => {
    // Reset so prior test order doesn't pollute the assertion.
    probe.orders = undefined;
    probe.push = undefined;
    probe.betaEnabled = undefined;
    await stack.http.writeOk("probe:write:read-config", {}, tenantAdmin);
    // typeof catches a handle path silently returning the broad union; the betaEnabled value
    // itself is checked in the next test.
    expect(typeof probe.orders).toBe("number");
    expect(typeof probe.push).toBe("boolean");
    expect(typeof probe.betaEnabled).toBe("boolean");
  });

  test("r.config() single-key form value is settable/readable via ctx.config", async () => {
    expect(configKeyDemoFeature.exports.betaEnabled.name).toBe("configkeydemo:config:beta-enabled");

    const configFn = accessorFor(tenantAdmin.tenantId, tenantAdmin.id);
    expect(await configFn(configKeyDemoFeature.exports.betaEnabled)).toBe(false);

    await set("configkeydemo:config:beta-enabled", true, tenantAdmin);
    expect(await configFn(configKeyDemoFeature.exports.betaEnabled)).toBe(true);
  });
});

// --- config.values query ---

describe("config.values query handler", () => {
  test("returns all visible config values for user", async () => {
    const values = await queryValues(tenantAdmin);

    expect(values["app:config:service-url"]).toBeDefined();
    expect(values["app:config:mail-server"]).toBeDefined();
    expect(values["invoicing:config:mail-signature"]).toBeDefined();
    expect(values["notifications:config:push-enabled"]).toBeDefined();
    expect(values["orders:config:max-order-count"]).toBeDefined();
  });

  test("filters by read access", async () => {
    const values = await queryValues(normalUser);

    expect(values["invoicing:config:mail-signature"]).toBeDefined();
    expect(values["notifications:config:push-enabled"]).toBeDefined();
    expect(values["orders:config:max-order-count"]).toBeDefined();
    // Keys restricted to Admin/SystemAdmin stay hidden.
    expect(values["app:config:service-url"]).toBeUndefined();
    expect(values["app:config:mail-server"]).toBeUndefined();
  });

  test("keys narrows the result to the requested keys, still behind read access", async () => {
    const values = await queryValues(normalUser, {
      keys: ["orders:config:max-order-count", "app:config:service-url"],
    });

    expect(Object.keys(values)).toEqual(["orders:config:max-order-count"]);
  });
});

// --- config.schema query ---

describe("config.schema query handler", () => {
  test("returns key definitions filtered by read access", async () => {
    const schema = await stack.http.queryOk<Record<string, unknown>>(
      ConfigQueries.schema,
      {},
      normalUser,
    );

    expect(schema["invoicing:config:mail-signature"]).toBeDefined();
    expect(schema["app:config:service-url"]).toBeUndefined();
  });
});

// --- config.readiness query ---

describe("config.readiness query handler", () => {
  type Readiness = {
    missing: Array<{ key: string; scope: string; type: string }>;
    missingCount: number;
    missingTone: "default" | "warn";
  };

  // Each test uses a fresh tenant because the tests mutate required keys and
  // must not depend on one another's execution order.
  function readinessAdminFor(n: number) {
    return createTestUser({
      id: 700 + n,
      tenantId: `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`,
    });
  }

  const readiness = (user: User) =>
    stack.http.queryOk<Readiness>(ConfigQueries.readiness, {}, user);
  const missingKeys = async (user: User) => (await readiness(user)).missing.map((m) => m.key);

  test("lists required keys without a usable value — and only those", async () => {
    const keys = await missingKeys(readinessAdminFor(1));

    expect(keys).toContain("transport:config:smtp-host");
    expect(keys).toContain("transport:config:api-url");
    expect(keys).toContain("transport:config:timeout");
    // Non-required keys never show up, configured or not.
    expect(keys).not.toContain("app:config:mail-server");
    expect(keys).not.toContain("orders:config:max-order-count");
  });

  test("missingCount matches missing.length and missingTone is warn while something is missing", async () => {
    const result = await readiness(readinessAdminFor(6));

    expect(result.missingCount).toBe(result.missing.length);
    expect(result.missingCount).toBeGreaterThan(0);
    expect(result.missingTone).toBe("warn");
  });

  test("missingCount is 0 and missingTone is default once every required key is set", async () => {
    const admin = readinessAdminFor(7);
    await set("transport:config:smtp-host", "smtp.example.com", admin);
    await set("transport:config:api-url", "https://api.example.com", admin);
    await set("transport:config:webhook-url", "https://webhook.example.com", admin);
    await set("transport:config:timeout", 30, admin);

    expect(await readiness(admin)).toMatchObject({
      missing: [],
      missingCount: 0,
      missingTone: "default",
    });
  });

  test("whitespace-only text value still counts as missing (requireNonEmpty parity)", async () => {
    const admin = readinessAdminFor(2);
    await set("transport:config:api-url", "   ", admin);

    expect(await missingKeys(admin)).toContain("transport:config:api-url");
  });

  test("a real value clears the key from the missing list", async () => {
    const admin = readinessAdminFor(3);
    await set("transport:config:api-url", "https://api.example.com", admin);
    await set("transport:config:timeout", 30, admin);

    const keys = await missingKeys(admin);
    expect(keys).not.toContain("transport:config:api-url");
    expect(keys).not.toContain("transport:config:timeout");
    // Untouched required keys stay missing.
    expect(keys).toContain("transport:config:smtp-host");
  });

  test("filters by read access", async () => {
    const keys = await missingKeys(normalUser);

    // read: all (tenant-scope default) → visible to a plain User
    expect(keys).toContain("transport:config:webhook-url");
    // read: admin-only → hidden from a plain User even though unset
    expect(keys).not.toContain("transport:config:smtp-host");
  });

  test("readiness is per-tenant: another tenant still sees the keys as missing", async () => {
    const keys = await missingKeys(otherTenantAdmin);

    expect(keys).toContain("transport:config:api-url");
    expect(keys).toContain("transport:config:timeout");
  });

  test("schema query exposes the required flag for UI rendering", async () => {
    const schema = await stack.http.queryOk<Record<string, { required?: boolean }>>(
      ConfigQueries.schema,
      {},
      tenantAdmin,
    );
    expect(schema["transport:config:smtp-host"]?.required).toBe(true);
    expect(schema["app:config:mail-server"]?.required).toBeUndefined();
  });
});

// --- Type validation ---

describe("type validation", () => {
  // An unknown config key maps to NotFoundError; the reason carries the snake entity name.
  test.each<[string, string, unknown, User, string]>([
    [
      "string for number key",
      "orders:config:max-order-count",
      "not a number",
      tenantAdmin,
      "invalid_type",
    ],
    ["number for boolean key", "notifications:config:push-enabled", 42, normalUser, "invalid_type"],
    ["unknown config key", "nonexistent:config:key", "test", systemAdmin, "config_key_not_found"],
  ])("rejects %s", async (_name, key, value, user, reason) => {
    expectErrorIncludes(await setErr(key, value, user), reason);
  });
});

// --- Encrypted config ---

describe("encrypted config", () => {
  const KEY = "integration:config:api-secret";
  const readDecrypted = () => accessorFor(TENANT_1, systemAdmin.id)(KEY);

  test("encrypted value is stored encrypted in DB, read back decrypted", async () => {
    await set(KEY, "sk-super-secret-key-12345", systemAdmin);

    expect(await readDecrypted()).toBe("sk-super-secret-key-12345");

    const [raw] = await selectMany(stack.db, configValuesTable, { key: KEY });
    const rawValue = raw?.value as string;
    expect(rawValue).not.toBe("sk-super-secret-key-12345");
    expect(rawValue).not.toContain("sk-super-secret");
  });

  test("non-SystemAdmin cannot read encrypted key", async () => {
    expect((await queryValues(tenantAdmin))[KEY]).toBeUndefined();
  });

  test("config.values returns masked value for encrypted key even with read access", async () => {
    const values = await queryValues(systemAdmin);
    expect(values[KEY]).toBeDefined();
    expect(values[KEY]?.value).toBe("••••••");
  });

  test("ctx.config() returns decrypted value", async () => {
    expect(await readDecrypted()).toBe("sk-super-secret-key-12345");
  });

  test("reading an encrypted value with no cipher wired throws instead of leaking ciphertext", async () => {
    const noCipher = accessorFor(TENANT_1, systemAdmin.id, createConfigResolver({}));
    await expect(noCipher(KEY)).rejects.toThrow(/encrypted but no cipher/);
  });
});

// --- Config lifecycle events ---
// Each (key, scope) pair is its own aggregate stream with auto-lifecycle events
// `config-value.created / .updated / .deleted`.

type ConfigEventRow = {
  readonly type: string;
  readonly aggregateId: string;
  readonly tenantId: string;
  readonly payload: Record<string, unknown>;
};

describe("configValue lifecycle events", () => {
  const PROBE_KEY = "integration:config:lifecycle-probe";

  const allConfigEvents = () =>
    selectMany<ConfigEventRow>(stack.db, eventsTable, { aggregateType: "config-value" });

  const createdFor = async (key: string) =>
    (await allConfigEvents()).filter(
      (e) => e.type === "config-value.created" && (e.payload as { key?: string })?.key === key,
    );

  // An update event carries only the changed keys, so the stream is found through its created event;
  // the latest one of the writing tenant, since other tenants set the same key.
  async function lastUpdatePayload(key: string) {
    const events = await selectMany<ConfigEventRow>(
      stack.db,
      eventsTable,
      { aggregateType: "config-value", tenantId: tenantAdmin.tenantId },
      { orderBy: [{ col: "id" }] },
    );
    const created = events.findLast(
      (e) => e.type === "config-value.created" && (e.payload as { key?: string })?.key === key,
    );
    if (!created) throw new Error(`no created event for ${key}`);
    const updates = events.filter(
      (e) => e.aggregateId === created.aggregateId && e.type === "config-value.updated",
    );
    expect(updates.length).toBeGreaterThanOrEqual(1);
    return updates[updates.length - 1]?.payload;
  }

  test("set emits configValue.updated carrying the serialized new value", async () => {
    await set("orders:config:max-order-count", 250, tenantAdmin);

    const payload = await lastUpdatePayload("orders:config:max-order-count");
    expect((payload as { changes?: { value?: string } })?.changes?.value).toBe(JSON.stringify(250));
  });

  test("reset emits configValue.deleted for the value row", async () => {
    await set("invoicing:config:mail-signature", "Cheers", tenantAdmin);
    await reset("invoicing:config:mail-signature", tenantAdmin);

    const deletes = (await allConfigEvents()).filter(
      (e) =>
        e.type === "config-value.deleted" &&
        (e.payload as { previous?: { key?: string } })?.previous?.key ===
          "invoicing:config:mail-signature",
    );
    expect(deletes.length).toBeGreaterThanOrEqual(1);
  });

  test("reset of a number key that was never set succeeds as a no-op", async () => {
    const key = "orders:config:unset-quota";
    const eventsBefore = await allConfigEvents();

    await reset(key, tenantAdmin);

    expect(await accessorFor(tenantAdmin.tenantId, tenantAdmin.id)(key)).toBeUndefined();
    expect((await allConfigEvents()).length).toBe(eventsBefore.length);
  });

  // lifecycle-probe is touched by no earlier scenario, so its first event must be .created.
  test("first set on a fresh key emits configValue.created with key + serialized value", async () => {
    await set(PROBE_KEY, "alpha", tenantAdmin);

    const created = await createdFor(PROBE_KEY);
    expect(created.length).toBe(1);
    expect(created[0]?.payload).toMatchObject({ key: PROBE_KEY, value: JSON.stringify("alpha") });
  });

  // MSPs reading across aggregates need `previous` to undo on a parent-FK move, or replays break.
  test("subsequent set emits configValue.updated carrying both changes and previous", async () => {
    await set(PROBE_KEY, "beta", tenantAdmin);

    const payload = (await lastUpdatePayload(PROBE_KEY)) as {
      changes?: { value?: string };
      previous?: { value?: string; key?: string };
    };
    expect(payload.changes?.value).toBe(JSON.stringify("beta"));
    expect(payload.previous?.value).toBe(JSON.stringify("alpha"));
    expect(payload.previous).not.toHaveProperty("key");
  });

  test("encrypted-key plaintext never appears in the event payload", async () => {
    await set("integration:config:api-secret", "rotated-secret-987", systemAdmin);

    const created = await createdFor("integration:config:api-secret");
    expect(created.length).toBeGreaterThanOrEqual(1);
    const serializedPayload = JSON.stringify(created[created.length - 1]?.payload);
    expect(serializedPayload).not.toContain("rotated-secret-987");
  });
});

// --- Scenario 7: Bounds enforcement on numeric keys (min 1, max 1000) ---
// A value outside the range hard-rejects; silent clamping is ruled out (see ConfigBounds).

describe("scenario 7: bounds enforcement", () => {
  const boundedKey = "orders:config:max-upload-size-mb";

  test.each([500, 1, 1000])("accepts %d (inside bounds, boundaries included)", async (value) => {
    expect(await set(boundedKey, value, tenantAdmin)).toMatchObject({ value });
  });

  // tenantAdmin passes the access check, so bounds override role-grants.
  test.each([0, 10_000, -1])(
    "rejects %d with out_of_bounds despite the write role",
    async (value) => {
      expectErrorIncludes(await setErr(boundedKey, value, tenantAdmin), "out_of_bounds");
    },
  );
});

// --- Scenario 8: App-Boot-Overrides ---
// Overrides sit between the scope-specific rows and the declared default: a better default
// for this deploy, not a hard policy, so a deliberate admin Set still wins.

describe("scenario 8: app-boot overrides", () => {
  const OVERRIDE_KEY = "orders:config:max-order-count";

  test("validateAppOverrides throws synchronously for bad values (prevents broken deploy)", () => {
    expect(() =>
      validateAppOverrides(stack.registry, {
        "orders:config:max-upload-size-mb": 99_999, // above bounds.max = 1000
      }),
    ).toThrow(/above bounds\.max/i);

    expect(() => validateAppOverrides(stack.registry, { "does-not-exist:config:foo": 1 })).toThrow(
      /unknown config key/i,
    );
  });

  test("override is returned when no row exists for the key", async () => {
    const freshTenant = "00000000-0000-4000-8000-0000000000aa";
    const overridden = resolverWithOverrides({ [OVERRIDE_KEY]: 250 });

    expect(await getFor(OVERRIDE_KEY, freshTenant, freshTenant, overridden)).toBe(250);
  });

  test("tenant-row wins over app-boot-override (admin intent > deploy default)", async () => {
    await set(OVERRIDE_KEY, 77, tenantAdmin);
    const overridden = resolverWithOverrides({ [OVERRIDE_KEY]: 250 });

    expect(await getFor(OVERRIDE_KEY, tenantAdmin.tenantId, tenantAdmin.id, overridden)).toBe(77);
  });

  test("falls back to feature-declared default when no row AND no override", async () => {
    const freshTenant = "00000000-0000-4000-8000-000000000999";

    expect(await getFor(OVERRIDE_KEY, freshTenant, freshTenant, createConfigResolver())).toBe(100);
  });
});

// --- Scenario 9: Computed resolver (plan-based values) ---
// Cascade order: admin intent > deploy default > plan default (computed) > hard default.

describe("scenario 9: computed resolver", () => {
  const COMPUTED_KEY = "orders:config:plan-based-quota-gb";

  test.each<[string, User, number]>([
    ["Pro-plan value for Tenant 2 (endsWith 0002)", otherTenantAdmin, 500],
    ["basic-plan value for Tenant 1 (no Pro suffix)", tenantAdmin, 50],
  ])("computed returns %s", async (_plan, user, quota) => {
    expect(await getFor(COMPUTED_KEY, user.tenantId, user.id)).toBe(quota);
  });

  test("row wins over computed — admin SET beats plan-default", async () => {
    await set(COMPUTED_KEY, 999, tenantAdmin);

    expect(await getFor(COMPUTED_KEY, tenantAdmin.tenantId, tenantAdmin.id)).toBe(999);
  });

  // An app-override on a computed key would silently bypass the plan logic.
  test("app-override on a computed key is rejected at validation time", () => {
    expect(() => validateAppOverrides(stack.registry, { [COMPUTED_KEY]: 77 })).toThrow(
      /computed resolver.*app-overrides would silently bypass/i,
    );
  });
});

// --- Scenario 10: getWithSource — which cascade layer produced the value ---

describe("scenario 10: getWithSource reports source-of-truth", () => {
  const TENANT_KEY = "orders:config:max-order-count"; // default: 100, scope: tenant

  test("source=tenant-row when a tenant-row exists", async () => {
    await set(TENANT_KEY, 77, tenantAdmin);

    const traced = await sourceFor(TENANT_KEY, tenantAdmin.tenantId, tenantAdmin.id);
    expect(traced).toMatchObject({ value: 77, source: "tenant-row" });
  });

  test("source=default when no row, no override, no computed", async () => {
    const freshTenant = "00000000-0000-4000-8000-0000000000dd";

    const traced = await sourceFor(TENANT_KEY, freshTenant, freshTenant);
    expect(traced).toMatchObject({ value: 100, source: "default" });
  });

  test("source=app-override when appOverrides has the key and no row exists", async () => {
    const overridden = resolverWithOverrides({ [TENANT_KEY]: 333 });
    const freshTenant = "00000000-0000-4000-8000-0000000000ee";

    const traced = await sourceFor(TENANT_KEY, freshTenant, freshTenant, overridden);
    expect(traced).toMatchObject({ value: 333, source: "app-override" });
  });

  test("source=computed when no row AND no override AND keyDef.computed exists", async () => {
    const freshTenant = "00000000-0000-4000-8000-0000000000ff";

    const traced = await sourceFor("orders:config:plan-based-quota-gb", freshTenant, freshTenant);
    expect(traced).toMatchObject({ source: "computed", value: 50 });
  });

  test("source=missing when no row, no override, no computed, no default", async () => {
    const noDefaultKey = createTenantConfig("number");
    const freshTenant = "00000000-0000-4000-8000-000000000011";
    const traced = await resolver.getWithSource(
      "throwaway:config:no-default",
      noDefaultKey,
      freshTenant,
      freshTenant,
      stack.db,
    );
    expect(traced.value).toBeUndefined();
    expect(traced.source).toBe("missing");
  });

  test("get() and getWithSource() return equivalent values for the same cascade", async () => {
    const flat = await getFor(TENANT_KEY, tenantAdmin.tenantId, tenantAdmin.id);
    const traced = await sourceFor(TENANT_KEY, tenantAdmin.tenantId, tenantAdmin.id);
    expect(traced.value).toBe(flat);
  });
});

// --- Scenario 11: Config Seeding ---
// Seeds are deploy-time defaults written as system-rows: above app-override and default,
// below any explicit user/tenant row.

describe("scenario 11: config seeding", () => {
  const SEED_THEME = "seeddemo:config:theme-color";
  const SEED_MAINT = "seeddemo:config:maintenance-mode";
  const T1 = "00000000-0000-4000-8000-0000000000aa";
  const T2 = "00000000-0000-4000-8000-0000000000bb";
  const T3 = "00000000-0000-4000-8000-0000000000cc";

  beforeAll(async () => {
    const seedDefs = stack.registry
      .getAllConfigSeeds()
      .filter((s) => s.key.startsWith("seeddemo:"));
    await seedConfigValues(
      seedDefs,
      configValuesTable,
      configValueEntity,
      stack.registry,
      stack.db,
    );
  });

  test("returns seed value when no row exists", async () => {
    expect(await accessorFor(T1, T1)(SEED_THEME)).toBe("dark");
  });

  test("system-scope seed produces system-row in cascade", async () => {
    expect(await accessorFor(T1, T1)(SEED_MAINT)).toBe(true);
  });

  test("getWithSource reports source=system-row for seeded values", async () => {
    const traced = await sourceFor(SEED_THEME, T2, T2);
    expect(traced).toMatchObject({ value: "dark", source: "system-row" });
  });

  test("seed + app-override: seed wins (system-row > app-override)", async () => {
    const overridden = resolverWithOverrides({ [SEED_THEME]: "pink" });

    expect(await accessorFor(T3, T3, overridden)(SEED_THEME)).toBe("dark");
  });

  test("admin override beats seed (tenant-row > system-row)", async () => {
    await set(SEED_THEME, "red", tenantAdmin);

    expect(await accessorFor(tenantAdmin.tenantId, tenantAdmin.id)(SEED_THEME)).toBe("red");
  });
});

// --- Pattern validation (text keys) ---

describe("pattern validation", () => {
  const HEX_KEY = "patterned:config:hex-color";
  const admin = createTestUser({ id: 99, roles: ["Admin"] });

  test.each([
    ["#abc123", "a valid value"],
    ["", "the empty value (allow-empty branch)"],
  ])("accepts %p: %s", async (value) => {
    expect(await set(HEX_KEY, value, admin)).toMatchObject({ value });
  });

  test.each([
    "tomato",
    // style-breakout attempt: no CSS injection survives
    "#fff;}</style><script>",
  ])("hard-rejects %p with invalid_format", async (value) => {
    expectErrorIncludes(await setErr(HEX_KEY, value, admin), "invalid_format");
  });
});

// --- Async per-key validator ---

describe("key validate (async write gate)", () => {
  const ENDPOINT = "validated:config:endpoint";
  const FRESH = "validated:config:fresh";
  const admin = createTestUser({ id: 98, roles: ["Admin"] });

  const storedValue = async (key: string): Promise<unknown> =>
    (await queryValues(admin))[key]?.value;

  test("valid value passes the validator and is stored", async () => {
    await set(ENDPOINT, "https://example.com/api", admin);
    expect(await storedValue(ENDPOINT)).toBe("https://example.com/api");
  });

  test("rejected value returns the validator's error and keeps the previous value", async () => {
    await set(ENDPOINT, "https://kept.example.com", admin);
    const error = await setErr(ENDPOINT, "http://localhost:8080", admin);
    expect(error.httpStatus).toBe(422);
    expectErrorIncludes(error, "test_endpoint_not_public");
    expect(await storedValue(ENDPOINT)).toBe("https://kept.example.com");
  });

  test("rejected value on a key without prior value persists nothing", async () => {
    const error = await setErr(FRESH, "http://localhost", admin);
    expectErrorIncludes(error, "test_endpoint_not_public");
    expect(await storedValue(FRESH)).toBe("");
  });

  test("validator receives qualified key, resolved scope and the caller's tenant", async () => {
    validatorCalls.length = 0;
    await set(ENDPOINT, "https://ctx.example.com", admin);
    expect(validatorCalls).toEqual([
      {
        value: "https://ctx.example.com",
        ctx: { key: ENDPOINT, scope: "tenant", tenantId: admin.tenantId, userId: null },
      },
    ]);
  });

  test("validator db only sees rows of the tenant the value is written for", async () => {
    const otherAdmin = createTestUser({
      id: 99,
      roles: ["Admin"],
      tenantId: "00000000-0000-4000-8000-0000000000aa",
    });
    await set(ENDPOINT, "https://other-tenant.example.com", otherAdmin);
    await set(ENDPOINT, "https://own-tenant.example.com", admin);
    tenantsSeenByValidator.length = 0;
    await set("validated:config:probe", "x", admin);
    // Tenant-mode reads include the shared system rows by design; the point is no other tenant.
    expect(tenantsSeenByValidator).toHaveLength(1);
    expect(tenantsSeenByValidator[0]).toContain(admin.tenantId);
    expect(tenantsSeenByValidator[0]).not.toContain(otherAdmin.tenantId);
  });

  test("a non-Kumiko error from the validator fails the write without persisting", async () => {
    await set(ENDPOINT, "https://before-crash.example.com", admin);
    const error = await setErr(ENDPOINT, "boom", admin);
    expect(error.httpStatus).toBeGreaterThanOrEqual(500);
    expect(error.code).toBe("internal_error");
    expect(await storedValue(ENDPOINT)).toBe("https://before-crash.example.com");
  });
});
