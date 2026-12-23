import { beforeAll, describe, expect, test } from "bun:test";
import { seedConfigValues } from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigCascade,
  ConfigKeyDefinition,
  ConfigKeyType,
  ConfigValueSource,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  access,
  createSystemConfig,
  createSystemSeed,
  createTenantConfig,
  createTenantSeed,
  createUserConfig,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { buildEnvConfigOverrides } from "../app-overrides.ts";
import { createConfigAccessorFactory, createConfigFeature } from "../feature.ts";
import { type ConfigResolver, createConfigResolver } from "../resolver.ts";
import { configValueEntity, configValuesTable } from "../table.ts";
import { ConfigHandlers, ConfigQueries } from "../web/constants.ts";

let resolver: ConfigResolver;

const tenantAdmin = createTestUser({ id: 2 });

let computedWithRowCalls = 0;

const cascadeFeature = defineFeature("cascade-test", (r) => {
  r.requires({ features: ["config"] });

  r.config({
    keys: {
      tenantKey: createTenantConfig("text", {
        default: "DEFAULT_TENANT",
        read: access.all,
        write: access.all,
      }),
      userKey: createUserConfig("text", {
        default: "DEFAULT_USER",
        read: access.all,
        write: access.all,
      }),
      // User-scope key whose only stored row is a system-row (via seed).
      // Exercises the user → tenant → SYSTEM_TENANT_ID cascade rung.
      userInheritKey: createUserConfig("text", {
        default: "DEFAULT_USER_INHERIT",
        read: access.all,
        write: access.all,
      }),
      systemKey: createSystemConfig("text", {
        default: "DEFAULT_SYSTEM",
        read: access.systemAdmin,
        write: access.systemAdmin,
      }),
      numberKey: createTenantConfig("number", {
        default: 0,
        read: access.all,
        write: access.all,
      }),
      querySelectKey: createTenantConfig("select", {
        optionsQuery: "cascade-test:query:select-options",
        default: "DEFAULT_SELECT",
        read: access.all,
        write: access.all,
      }),
      booleanKey: createTenantConfig("boolean", {
        default: false,
        read: access.all,
        write: access.all,
      }),
      computedKey: createTenantConfig("number", {
        // Plan-based stub: always returns 42 so the test can assert the
        // `computed` level shows up between app-override and default.
        computed: async () => 42,
        read: access.all,
        write: access.all,
      }),
      // Has a stored row AND a computed resolver: the row must win without
      // ever running computed.
      computedWithRowKey: createTenantConfig("number", {
        computed: async () => {
          computedWithRowCalls++;
          return 7;
        },
        read: access.all,
        write: access.all,
      }),
      // End-to-end seam key: a plain scope factory carrying an `env` binding
      // so buildEnvConfigOverrides reads it off the real registry under the
      // qualified name define-feature assigns.
      envKey: createSystemConfig("text", {
        env: "CASCADE_ENV_VALUE",
        default: "DEFAULT_ENV",
        read: access.all,
        write: access.all,
      }),
    },
    seeds: {
      tenantKey: createTenantSeed({ value: "SEED_TENANT" }),
      systemKey: createSystemSeed({ value: "SEED_SYSTEM" }),
      userInheritKey: createSystemSeed({ value: "SEED_SYSTEM_FOR_USER" }),
      computedWithRowKey: createSystemSeed({ value: 5 }),
    },
  });
});

const configFeature = createConfigFeature();

const TENANT_KEY = "cascade-test:config:tenant-key";
const USER_KEY = "cascade-test:config:user-key";
const USER_INHERIT_KEY = "cascade-test:config:user-inherit-key";
const SYSTEM_KEY = "cascade-test:config:system-key";
const NUMBER_KEY = "cascade-test:config:number-key";
const BOOLEAN_KEY = "cascade-test:config:boolean-key";
const QUERY_SELECT_KEY = "cascade-test:config:query-select-key";
const COMPUTED_KEY = "cascade-test:config:computed-key";
const COMPUTED_WITH_ROW_KEY = "cascade-test:config:computed-with-row-key";
const ENV_KEY = "cascade-test:config:env-key";

const stack = setupTestStackForSuite(() => {
  resolver = createConfigResolver();

  return {
    features: [configFeature, cascadeFeature],
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
  };
});

beforeAll(async () => {
  // Execute seeds defined in the cascade-test feature
  const seedDefs = stack.registry
    .getAllConfigSeeds()
    .filter((s) => s.key.startsWith("cascade-test:"));
  await seedConfigValues(seedDefs, configValuesTable, configValueEntity, stack.registry, stack.db);
});

type Level = ConfigCascade["levels"][number];

function keyDefOf(key: string): ConfigKeyDefinition<ConfigKeyType> {
  const keyDef = stack.registry.getConfigKey(key);
  expect(keyDef).toBeDefined();
  return keyDef!;
}

function cascadeOf(key: string, using: ConfigResolver = resolver) {
  return using.getCascade(key, keyDefOf(key), tenantAdmin.tenantId, tenantAdmin.id, stack.db);
}

function batchOf(keys: string[]) {
  const keyDefs = new Map(keys.map((key) => [key, keyDefOf(key)]));
  return resolver.getCascadeBatch(keys, keyDefs, tenantAdmin.tenantId, tenantAdmin.id, stack.db);
}

function levelOf(cascade: ConfigCascade | undefined, source: Level["source"]) {
  return cascade?.levels.find((l) => l.source === source);
}

function activeLevels(cascade: ConfigCascade) {
  return cascade.levels.filter((l) => l.isActive);
}

function setValue(key: string, value: string | number, scope?: "tenant" | "user") {
  return stack.http.writeOk(
    ConfigHandlers.set,
    { key, value, ...(scope !== undefined && { scope }) },
    tenantAdmin,
  );
}

function resetTenantValue(key: string) {
  return stack.http.writeOk(ConfigHandlers.reset, { key, scope: "tenant" }, tenantAdmin);
}

function queryCascade(payload: { keys?: string[] }, user: ReturnType<typeof createTestUser>) {
  return stack.http.queryOk<Record<string, ConfigCascade>>(ConfigQueries.cascade, payload, user);
}

describe("getCascade", () => {
  test("tenant-scope key with system-row (from seed) + default", async () => {
    const cascade = await cascadeOf(TENANT_KEY);

    expect(cascade.levels.length).toBeGreaterThanOrEqual(4);
    // Seed creates a system-row (tenantId = SYSTEM_TENANT_ID)
    expect(levelOf(cascade, "system-row")).toMatchObject({ hasValue: true, value: "SEED_TENANT" });
    expect(levelOf(cascade, "tenant-row")).toMatchObject({ hasValue: false });
    expect(levelOf(cascade, "default")).toBeDefined();
    expect(activeLevels(cascade).map((l) => l.source)).toEqual(["system-row"]);
  });

  test("tenant-scope key without tenant-row — default active", async () => {
    const cascade = await cascadeOf(NUMBER_KEY);

    expect(cascade.levels.length).toBeGreaterThanOrEqual(4);
    expect(levelOf(cascade, "tenant-row")).toMatchObject({ hasValue: false });
    expect(levelOf(cascade, "system-row")).toMatchObject({ hasValue: false });
    expect(activeLevels(cascade)).toEqual([
      expect.objectContaining({ source: "default", value: 0 }),
    ]);
  });

  test("tenant-scope key with default only (no rows)", async () => {
    const cascade = await cascadeOf(BOOLEAN_KEY);
    expect(activeLevels(cascade)).toEqual([
      expect.objectContaining({ source: "default", value: false }),
    ]);
  });

  test("user-scope key with user + tenant-row", async () => {
    await setValue(USER_KEY, "TENANT_VAL", "tenant");
    await setValue(USER_KEY, "USER_VAL", "user");

    const cascade = await cascadeOf(USER_KEY);

    expect(levelOf(cascade, "user-row")).toMatchObject({ value: "USER_VAL", isActive: true });
    expect(levelOf(cascade, "tenant-row")).toMatchObject({ value: "TENANT_VAL", isActive: false });
  });

  test("user-scope key falls through to system-row when no user/tenant row exists", async () => {
    // No user-row, no tenant-row for this key — only a seeded system-row.
    // Before the user-cascade gained a SYSTEM_TENANT_ID rung, this resolved
    // straight to the static default, skipping the operator-set system value.
    const cascade = await cascadeOf(USER_INHERIT_KEY);

    expect(levelOf(cascade, "user-row")).toMatchObject({ hasValue: false });
    expect(levelOf(cascade, "tenant-row")).toMatchObject({ hasValue: false });
    expect(levelOf(cascade, "system-row")).toMatchObject({
      hasValue: true,
      value: "SEED_SYSTEM_FOR_USER",
      isActive: true,
    });
    expect(cascade).toMatchObject({ value: "SEED_SYSTEM_FOR_USER", source: "system-row" });
  });

  test("system-scope key with system-row + default", async () => {
    const cascade = await cascadeOf(SYSTEM_KEY);

    expect(cascade.levels.length).toBeGreaterThanOrEqual(3);
    expect(levelOf(cascade, "system-row")).toMatchObject({
      hasValue: true,
      value: "SEED_SYSTEM",
      isActive: true,
    });
  });
});

describe("getCascadeBatch", () => {
  test("batch returns cascades for multiple keys", async () => {
    const cascades = await batchOf([TENANT_KEY, NUMBER_KEY, BOOLEAN_KEY]);

    expect(cascades.size).toBe(3);
    for (const [, cascade] of cascades) {
      expect(cascade.levels.length).toBeGreaterThanOrEqual(4);
    }
  });

  test("empty keys returns empty map", async () => {
    expect((await batchOf([])).size).toBe(0);
  });

  test("user-scope key resolves its system-row via the batch preload", async () => {
    // The batch path preloads rows with selectConfigRowsForKeys (no scope
    // gate) and matches them per (tenantId, userId) in buildCascade. This
    // pins that a user-scope key's system-row is preloaded AND surfaced —
    // the single-key path proves the lookup, this proves the preload feeds it.
    const cascade = (await batchOf([USER_INHERIT_KEY])).get(USER_INHERIT_KEY);

    expect(cascade).toBeDefined();
    expect(levelOf(cascade, "system-row")).toMatchObject({
      hasValue: true,
      value: "SEED_SYSTEM_FOR_USER",
      isActive: true,
    });
    expect(cascade).toMatchObject({ value: "SEED_SYSTEM_FOR_USER", source: "system-row" });
  });
});

describe("cascade levels — non-DB sources", () => {
  test("computed key shows as active computed level when no row exists", async () => {
    const cascade = await cascadeOf(COMPUTED_KEY);

    expect(levelOf(cascade, "computed")).toMatchObject({
      hasValue: true,
      value: 42,
      isActive: true,
    });
    expect(cascade).toMatchObject({ value: 42, source: "computed" });
  });

  test("app-override appears above computed/default when set in resolver options", async () => {
    // The main `resolver` has no appOverrides and would skip this path.
    const overrideResolver = createConfigResolver({
      appOverrides: new Map<string, string | number | boolean>([[BOOLEAN_KEY, true]]),
    });

    const cascade = await cascadeOf(BOOLEAN_KEY, overrideResolver);

    expect(levelOf(cascade, "app-override")).toMatchObject({
      hasValue: true,
      value: true,
      isActive: true,
    });
    // System-row stays empty; tenant-row also empty → override wins.
    expect(cascade).toMatchObject({ value: true, source: "app-override" });
  });

  test("end-to-end: env-declared key bridges through the real registry to the resolver", async () => {
    // The single flow none of the per-layer tests cover: a key declared via
    // createSystemConfig({ env }) on the REAL registry → its qualified
    // name (define-feature-assigned) → buildEnvConfigOverrides emits exactly
    // that key off getAllConfigKeys → resolver resolves it as app-override.
    // A mismatch in key-qualification across registry/bridge/resolver would
    // leave the per-layer stub/registry tests green and only break on the
    // first real consumer. This pins the seam at a real qualified string.
    const keyDef = keyDefOf(ENV_KEY);
    expect(keyDef.env).toBe("CASCADE_ENV_VALUE");

    const overrides = buildEnvConfigOverrides(stack.registry, { CASCADE_ENV_VALUE: "from-env" });
    expect(overrides.get(ENV_KEY)).toBe("from-env");

    const envResolver = createConfigResolver({ appOverrides: overrides });
    const result = await envResolver.getWithSource(
      ENV_KEY,
      keyDef,
      tenantAdmin.tenantId,
      tenantAdmin.id,
      stack.db,
    );

    // No stored rows → the env-bridged override wins over the declared "DEFAULT_ENV".
    expect(result).toMatchObject({ source: "app-override", value: "from-env" });
  });
});

describe("getWithSource", () => {
  function resolveWithSource(key: string, userId: string = tenantAdmin.id) {
    return resolver.getWithSource(key, keyDefOf(key), tenantAdmin.tenantId, userId, stack.db);
  }

  test("seeded system-row matches getCascade", async () => {
    const cascade = await cascadeOf(TENANT_KEY);
    const result = await resolveWithSource(TENANT_KEY);
    expect(result).toEqual({ value: "SEED_TENANT", source: "system-row" });
    expect(result.value).toBe(cascade.value);
    expect(result.source).toBe(cascade.source);
  });

  test("user-row beats tenant-row; another user sees the tenant-row", async () => {
    await setValue(USER_KEY, "TENANT_VAL", "tenant");
    await setValue(USER_KEY, "USER_VAL", "user");

    expect(await resolveWithSource(USER_KEY)).toEqual({ value: "USER_VAL", source: "user-row" });
    expect(await resolveWithSource(USER_KEY, createTestUser({ id: 77 }).id)).toEqual({
      value: "TENANT_VAL",
      source: "tenant-row",
    });
  });

  test.each<[string, string, string | number, ConfigValueSource]>([
    [
      "user-scope key falls through to the system-row",
      USER_INHERIT_KEY,
      "SEED_SYSTEM_FOR_USER",
      "system-row",
    ],
    ["no row falls back to the default", NUMBER_KEY, 0, "default"],
    ["no row falls back to computed", COMPUTED_KEY, 42, "computed"],
  ])("%s", async (_, key, value, source) => {
    expect(await resolveWithSource(key)).toEqual({ value, source });
  });

  test("a stored row wins without running computed", async () => {
    computedWithRowCalls = 0;
    expect(await resolveWithSource(COMPUTED_WITH_ROW_KEY)).toEqual({
      value: 5,
      source: "system-row",
    });
    expect(computedWithRowCalls).toBe(0);
  });
});

describe("reset cycle regression", () => {
  // Pins the executor-create-with-fresh-id contract: hard-delete + re-set must hit a NEW
  // aggregate stream. Deterministic IDs in configValueEntity without adjusting
  // set.write.ts would version_conflict here.
  test("set → reset → set succeeds (no version_conflict)", async () => {
    await setValue(NUMBER_KEY, 11, "tenant");
    await resetTenantValue(NUMBER_KEY);
    await setValue(NUMBER_KEY, 22, "tenant");

    expect(await cascadeOf(NUMBER_KEY)).toMatchObject({ value: 22, source: "tenant-row" });
  });
});

describe("clearing a query-backed select key", () => {
  // The settings form sends config:write:reset (not set "") for a cleared
  // optionsQuery select; set "" would pin an empty override.
  test("reset removes the tenant override so the cascade falls back to the default", async () => {
    await setValue(QUERY_SELECT_KEY, "picked", "tenant");
    expect(await cascadeOf(QUERY_SELECT_KEY)).toMatchObject({
      value: "picked",
      source: "tenant-row",
    });

    await resetTenantValue(QUERY_SELECT_KEY);

    expect(await cascadeOf(QUERY_SELECT_KEY)).toMatchObject({
      value: "DEFAULT_SELECT",
      source: "default",
    });
  });
});

describe("config:query:cascade handler", () => {
  test("systemAdmin sees all keys including SystemAdmin-restricted ones", async () => {
    const data = await queryCascade({}, TestUsers.systemAdmin);

    for (const key of [TENANT_KEY, NUMBER_KEY, BOOLEAN_KEY, SYSTEM_KEY]) {
      expect(data[key]).toBeDefined();
    }
    for (const cascade of Object.values(data)) {
      expect(Array.isArray(cascade.levels)).toBe(true);
    }
  });

  test("filters to specific keys when keys param is set", async () => {
    const data = await queryCascade({ keys: [TENANT_KEY] }, tenantAdmin);

    expect(Object.keys(data)).toEqual([TENANT_KEY]);
    expect(data[TENANT_KEY]).toBeDefined();
  });

  test("user without read access does not see SystemAdmin-restricted key", async () => {
    const data = await queryCascade({}, createTestUser({ id: 99, roles: ["User"] }));

    expect(data[SYSTEM_KEY]).toBeUndefined();
    // But keys with `read: access.all` stay visible to plain users.
    expect(data[TENANT_KEY]).toBeDefined();
  });
});

// getAll is public ConfigResolver surface for app authors (bulk export, dashboards) and no
// handler in this repo calls it, so calling it directly bypasses no dispatch path. It stays
// here because it shares the cascadeFeature/seed fixture above.
describe("getAll", () => {
  test("getAll picks the most specific row (user > tenant > system)", async () => {
    await setValue(TENANT_KEY, "TENANT_BULK");
    await setValue(USER_KEY, "USER_BULK");

    const all = await resolver.getAll(tenantAdmin.tenantId, tenantAdmin.id, stack.db);
    // getAll returns raw stored strings (JSON-serialized); deserialize for asserts.
    const storedValue = (key: string) => JSON.parse(all.get(key)?.value ?? "null");
    expect(storedValue(TENANT_KEY)).toBe("TENANT_BULK");
    expect(storedValue(USER_KEY)).toBe("USER_BULK");
    // System seed still present for keys without a more-specific row.
    expect(storedValue(SYSTEM_KEY)).toBe("SEED_SYSTEM");
  });
});
