import { beforeAll, describe, expect, test } from "bun:test";
import {
  access,
  type ConfigValueSource,
  createSeed,
  createSystemConfig,
  createSystemSeed,
  createTenantConfig,
  createTenantSeed,
  createUserConfig,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf } from "@cosmicdrift/kumiko-testing/helpers";
import { buildEnvConfigOverrides, validateAppOverrides } from "../app-overrides.ts";
import { seedAllConfigValues } from "../index.ts";
import { createConfigResolver } from "../resolver.ts";
import { configStackForSuite, newAdmin, newSystemAdmin, rungsOf } from "./config-stage.ts";

const open = { read: access.all, write: access.all };
const proTenantAdmin = newAdmin();
let computedPlanRuns = 0;

const ladder = defineFeature("ladder", (r) => {
  r.requires({ features: ["config"] });
  r.config({
    keys: {
      seeded: createTenantConfig("text", { ...open, default: "basic" }),
      theme: createTenantConfig("text", { ...open, default: "blue" }),
      personal: createUserConfig("text", { ...open, default: "basic" }),
      inherited: createUserConfig("text", { ...open, default: "basic" }),
      maintenance: createSystemConfig("boolean", {
        default: false,
        read: access.systemAdmin,
        write: access.systemAdmin,
      }),
      limit: createTenantConfig("number", {
        ...open,
        default: 0,
        bounds: { min: 0, max: 1000 },
      }),
      flag: createTenantConfig("boolean", { ...open, default: false }),
      unset: createTenantConfig("number", open),
      picked: createTenantConfig("select", {
        ...open,
        optionsQuery: "ladder:query:options",
        default: "first",
      }),
      planQuota: createTenantConfig("number", {
        ...open,
        default: 1,
        computed: async ({ tenantId }) => (tenantId === proTenantAdmin.tenantId ? 500 : 50),
      }),
      seededPlan: createTenantConfig("number", {
        ...open,
        computed: async () => {
          computedPlanRuns += 1;
          return 7;
        },
      }),
      fromEnv: createSystemConfig("text", { ...open, env: "LADDER_VALUE", default: "basic" }),
    },
    seeds: {
      seeded: createTenantSeed({ value: "seed" }),
      theme: createSeed({ value: "dark" }),
      inherited: createSystemSeed({ value: "seed" }),
      maintenance: createSystemSeed({ value: true }),
      seededPlan: createSystemSeed({ value: 5 }),
    },
  });
});

const SEEDED = "ladder:config:seeded";
const THEME = "ladder:config:theme";
const PERSONAL = "ladder:config:personal";
const INHERITED = "ladder:config:inherited";
const MAINTENANCE = "ladder:config:maintenance";
const LIMIT = "ladder:config:limit";
const FLAG = "ladder:config:flag";
const UNSET = "ladder:config:unset";
const PICKED = "ladder:config:picked";
const PLAN_QUOTA = "ladder:config:plan-quota";
const SEEDED_PLAN = "ladder:config:seeded-plan";
const FROM_ENV = "ladder:config:from-env";

const { stack, resolver, keyDefOf, set, reset, cascades, read, readWithSource } =
  configStackForSuite([ladder]);

const cascadeOf = ({ tenantId, id }: SessionUser, key: string, from = resolver) =>
  from.getCascade(key, keyDefOf(key), tenantId, id, stack.db);
const batchOf = ({ tenantId, id }: SessionUser, keys: string[]) => {
  const keyDefs = new Map(keys.map((key) => [key, keyDefOf(key)]));
  return resolver.getCascadeBatch(keys, keyDefs, tenantId, id, stack.db);
};
const resolverOverriding = (overrides: Record<string, string | number | boolean>) =>
  createConfigResolver({ appOverrides: validateAppOverrides(stack.registry, overrides) });

const viewer = newAdmin();

beforeAll(async () => {
  await seedAllConfigValues(stack.registry, stack.db);
  await set(viewer, PERSONAL, "ours", "tenant");
  await set(viewer, PERSONAL, "mine", "user");
});

type Rung = [string, string, string | number | boolean | undefined, ConfigValueSource, string];

const LADDER: Rung[] = [
  [
    "a seeded system row of a tenant key",
    SEEDED,
    "seed",
    "system-row",
    "tenant-row, *system-row=seed, app-override, computed, default=basic",
  ],
  [
    "a scopeless seed as a system row",
    THEME,
    "dark",
    "system-row",
    "tenant-row, *system-row=dark, app-override, computed, default=blue",
  ],
  [
    "the user row above the tenant row",
    PERSONAL,
    "mine",
    "user-row",
    "*user-row=mine, tenant-row=ours, system-row, app-override, computed, default=basic",
  ],
  [
    "the system row of a user key without own rows",
    INHERITED,
    "seed",
    "system-row",
    "user-row, tenant-row, *system-row=seed, app-override, computed, default=basic",
  ],
  [
    "the system row of a system key",
    MAINTENANCE,
    true,
    "system-row",
    "*system-row=true, app-override, computed, default=false",
  ],
  [
    "the default of a number",
    LIMIT,
    0,
    "default",
    "tenant-row, system-row, app-override, computed, *default=0",
  ],
  [
    "the default of a boolean",
    FLAG,
    false,
    "default",
    "tenant-row, system-row, app-override, computed, *default=false",
  ],
  [
    "the computed value above the default",
    PLAN_QUOTA,
    50,
    "computed",
    "tenant-row, system-row, app-override, *computed=50, default=1",
  ],
  [
    "a stored row above the computed value",
    SEEDED_PLAN,
    5,
    "system-row",
    "tenant-row, *system-row=5, app-override, computed=7, missing",
  ],
  [
    "nothing as missing",
    UNSET,
    undefined,
    "missing",
    "tenant-row, system-row, app-override, computed, *missing",
  ],
];

describe("the ladder of a key", () => {
  test.each(LADDER)("getCascade shows %s", async (_what, key, value, source, rungs) => {
    const cascade = await cascadeOf(viewer, key);
    expect(cascade).toMatchObject({ value, source });
    expect(rungsOf(cascade)).toBe(rungs);
  });

  test.each(LADDER)("a plain read answers with %s", async (_what, key, value, source) => {
    expect(await readWithSource(viewer, key)).toEqual({ value, source });
    expect(await read(viewer, key)).toBe(value);
  });

  test("getCascadeBatch answers every key like getCascade", async () => {
    const batch = await batchOf(
      viewer,
      LADDER.map(([, key]) => key),
    );
    expect([...batch].map(([key, cascade]) => [key, cascade.value, rungsOf(cascade)])).toEqual(
      LADDER.map(([, key, value, , rungs]) => [key, value, rungs]),
    );
  });

  test("getCascadeBatch of no keys is empty", async () => {
    expect((await batchOf(viewer, [])).size).toBe(0);
  });

  test("a colleague without a row of their own reads the tenant row", async () => {
    const colleague = colleagueOf(viewer);
    const traced = await readWithSource(colleague, PERSONAL);
    expect(traced).toEqual({ value: "ours", source: "tenant-row" });
  });

  test("a stored row wins without running computed", async () => {
    computedPlanRuns = 0;
    expect(await readWithSource(viewer, SEEDED_PLAN)).toEqual({ value: 5, source: "system-row" });
    expect(computedPlanRuns).toBe(0);
  });

  test("computed decides by the tenant", async () => {
    const traced = await readWithSource(proTenantAdmin, PLAN_QUOTA);
    expect(traced).toEqual({ value: 500, source: "computed" });
  });

  // getAll is public surface for app authors (bulk export, dashboards); no handler calls it.
  test("getAll picks the most specific row of every key", async () => {
    const admin = newAdmin();
    await set(admin, SEEDED, "ours");
    await set(admin, PERSONAL, "mine");
    const all = await resolver.getAll(admin.tenantId, admin.id, stack.db);
    const stored = [SEEDED, PERSONAL, MAINTENANCE].map((key) => all.get(key)?.value);
    expect(stored).toStrictEqual(['"ours"', '"mine"', "true"]);
  });
});

// Overrides are a better default for one deploy, not a policy: every stored row still wins.
describe("an app override", () => {
  test("wins over the default", async () => {
    const overriding = resolverOverriding({ [FLAG]: true, [LIMIT]: 250 });
    const flag = await cascadeOf(viewer, FLAG, overriding);
    expect(flag).toMatchObject({ value: true, source: "app-override" });
    expect(rungsOf(flag)).toBe(
      "tenant-row, system-row, *app-override=true, computed, default=false",
    );
    const limit = await readWithSource(viewer, LIMIT, overriding);
    expect(limit).toEqual({ value: 250, source: "app-override" });
    expect(await read(viewer, LIMIT, overriding)).toBe(250);
  });

  test("loses to a tenant row", async () => {
    const admin = newAdmin();
    await set(admin, LIMIT, 77);
    expect(await read(admin, LIMIT, resolverOverriding({ [LIMIT]: 250 }))).toBe(77);
  });

  test("loses to a seed", async () => {
    expect(await read(viewer, THEME, resolverOverriding({ [THEME]: "pink" }))).toBe("dark");
  });

  // Registry, env bridge and resolver must agree on the qualified name.
  test("comes from the environment variable the key declares", async () => {
    expect(keyDefOf(FROM_ENV).env).toBe("LADDER_VALUE");
    const appOverrides = buildEnvConfigOverrides(stack.registry, { LADDER_VALUE: "from-env" });
    expect(appOverrides.get(FROM_ENV)).toBe("from-env");
    const traced = await readWithSource(viewer, FROM_ENV, createConfigResolver({ appOverrides }));
    expect(traced).toEqual({ value: "from-env", source: "app-override" });
  });

  test.each<[string, string, number, RegExp]>([
    ["out of bounds", LIMIT, 99_999, /above bounds\.max/i],
    ["for an unknown key", "does-not-exist:config:foo", 1, /unknown config key/i],
    [
      "that would bypass computed",
      PLAN_QUOTA,
      77,
      /computed resolver.*app-overrides would silently bypass/i,
    ],
  ])("%s stops the boot", (_what, key, value, message) => {
    expect(() => validateAppOverrides(stack.registry, { [key]: value })).toThrow(message);
  });
});

describe("a tenant row", () => {
  test.each<[string, string, string | number]>([
    ["the default", LIMIT, 77],
    ["a computed value", PLAN_QUOTA, 999],
    ["a seed", THEME, "red"],
  ])("beats %s", async (_what, key, value) => {
    const admin = newAdmin();
    await set(admin, key, value);
    expect(await readWithSource(admin, key)).toEqual({ value, source: "tenant-row" });
    expect(await read(admin, key)).toBe(value);
  });

  // A reset hard-deletes; the next set must open a new stream instead of a version conflict.
  test("can be set again after a reset", async () => {
    const admin = newAdmin();
    await set(admin, LIMIT, 11, "tenant");
    await reset(admin, LIMIT, "tenant");
    await set(admin, LIMIT, 22, "tenant");
    expect(await cascadeOf(admin, LIMIT)).toMatchObject({ value: 22, source: "tenant-row" });
  });

  // The settings form resets a cleared optionsQuery select; set "" would pin an empty override.
  test("of a select is gone after a reset", async () => {
    const admin = newAdmin();
    await set(admin, PICKED, "picked", "tenant");
    expect(await cascadeOf(admin, PICKED)).toMatchObject({ value: "picked", source: "tenant-row" });
    await reset(admin, PICKED, "tenant");
    expect(await cascadeOf(admin, PICKED)).toMatchObject({ value: "first", source: "default" });
  });
});

describe("the cascade query", () => {
  test("shows a SystemAdmin every key with its rungs", async () => {
    const shown = await cascades(newSystemAdmin());
    expect(shown).toContainKeys([SEEDED, LIMIT, FLAG, MAINTENANCE]);
    expect(Object.values(shown).every(({ levels }) => Array.isArray(levels))).toBe(true);
  });

  test("narrows to the requested keys", async () => {
    expect(Object.keys(await cascades(newAdmin(), { keys: [SEEDED] }))).toEqual([SEEDED]);
  });

  test("hides a key the user may not read", async () => {
    const shown = await cascades(colleagueOf(viewer, ["User"]));
    expect(shown[SEEDED]).toBeDefined();
    expect(shown[MAINTENANCE]).toBeUndefined();
  });
});
