import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  createTierEngineFeature,
  tierAssignmentTable,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import {
  type SetupAppTestStackOptions,
  setupAppTestStack,
} from "@cosmicdrift/kumiko-dev-server/testing";
import { asRawClient, tableExists } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createSystemConfig,
  createTextField,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { resolveObservabilityWiring } from "@cosmicdrift/kumiko-framework/observability";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import * as z from "zod";
import { createTestDb, type TestStack, unsafePushTables } from "../stack/index.ts";
import { noteFeature } from "./seeded-app";

const NOTES_TABLE = "public.read_testing_notes";
const TIER_TABLE = "public.read_tier_assignments";
const METRICS_TOKEN = "setup-app-test-stack-metrics-token-minimum-32-chars!!";

const tierFeature = createTierEngineFeature({
  tierMap: { free: { features: [], caps: {} } },
  defaultTier: "free",
});

// The setup itself is under test, so every case boots a stack of its own.
async function withAppStack(
  feature: FeatureDefinition,
  options: SetupAppTestStackOptions,
  run: (stack: TestStack) => Promise<void>,
): Promise<void> {
  const stack = await setupAppTestStack([feature], options);
  try {
    await run(stack);
  } finally {
    await stack.cleanup();
  }
}

test("mounts the bundled features and creates the registry tables by default", async () => {
  await withAppStack(noteFeature, {}, async ({ registry, db }) => {
    expect(registry.getFeature("tenant")).toBeDefined();
    expect(await tableExists(db, NOTES_TABLE)).toBe(true);
    expect(await tableExists(db, "public.read_tenants")).toBe(true);
  });
});

test("includeBundled: false mounts only the given features", async () => {
  await withAppStack(noteFeature, { includeBundled: false }, async ({ registry }) => {
    expect(registry.getFeature("tenant")).toBeUndefined();
  });
});

test("registryTables: false leaves the entity tables uncreated", async () => {
  await withAppStack(noteFeature, { registryTables: false }, async ({ db }) => {
    expect(await tableExists(db, NOTES_TABLE)).toBe(false);
  });
});

test.each([
  ["without featureToggles", false],
  ["with featureToggles", true],
])("registryTables: false boots a tier-engine %s, its table is a manual push", async (_l, on) => {
  const options = { registryTables: false, featureToggles: on };
  await withAppStack(tierFeature, options, async ({ registry, db }) => {
    expect(registry.getFeature("feature-toggles") !== undefined).toBe(on);
    expect(await tableExists(db, TIER_TABLE)).toBe(false);
    await unsafePushTables(db, { tier_assignments: tierAssignmentTable });
    expect(await tableExists(db, TIER_TABLE)).toBe(true);
  });
});

test("the metrics option reaches buildServer", async () => {
  await withAppStack(noteFeature, resolveObservabilityWiring(METRICS_TOKEN), async ({ app }) => {
    expect((await app.request("/metrics")).status).toBe(401);

    const scraped = await app.request("/metrics", {
      headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    });
    expect(scraped.status).toBe(200);
    expect(scraped.headers.get("Content-Type")).toMatch(/openmetrics-text/);
  });
});

test("drops the ephemeral database when the registry push fails after the start", async () => {
  const brokenEntity = createEntity({
    name: "thing",
    table: "",
    fields: { note: createTextField({ personal: false, reason: "test_fixture" }) },
  });
  const brokenFeature = defineFeature("testing-broken", (r) => {
    r.entity(brokenEntity);
  });
  const dbName = `kumiko_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;

  await expect(setupAppTestStack([brokenFeature], { dbName })).rejects.toThrow(
    /zero-length delimited identifier/,
  );

  const probe = await createTestDb();
  try {
    const rows = await asRawClient(probe.db).unsafe<{ found: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${dbName}') AS found`,
    );
    expect(rows[0]?.found).toBe(false);
  } finally {
    await probe.cleanup();
  }
});

test('presets: ["config"] wires ctx.config to the value set by config:write:set', async () => {
  const CONFIG_PROBE_KEY = "config-probe:config:greeting";
  const configProbeFeature = defineFeature("config-probe", (r) => {
    r.requires({ features: ["config"] });
    r.config({
      keys: {
        greeting: createSystemConfig("text", {
          default: "default-greeting",
          write: access.systemAdmin,
          read: access.systemAdmin,
        }),
      },
    });
    r.writeHandler({
      name: "read-config",
      schema: z.object({}),
      handler: async (_event, ctx) => {
        // No optional chaining: a regression has to fail loudly instead of reading `undefined`.
        if (!ctx.config) throw new Error("ctx.config missing — fw#3313 regressed");
        return { isSuccess: true, data: { value: await ctx.config(CONFIG_PROBE_KEY) } };
      },
      access: { openToAll: { reason: "fw#3313 regression probe" } },
    });
  });

  await withAppStack(configProbeFeature, { presets: ["config"] }, async ({ http }) => {
    await http.writeOk(
      "config:write:set",
      { key: CONFIG_PROBE_KEY, value: "wired-through-preset" },
      TestUsers.systemAdmin,
    );
    expect(
      await http.writeOk("config-probe:write:read-config", {}, TestUsers.systemAdmin),
    ).toMatchObject({ value: "wired-through-preset" });
  });
});
