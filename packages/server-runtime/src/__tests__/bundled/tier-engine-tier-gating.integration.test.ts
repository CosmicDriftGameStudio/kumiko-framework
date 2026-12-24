// tier-engine with a tierMap, a default tier and a trial, mounted through composeFeatures.
// The resolver is built on the enforcing pool exactly as the prod boot does; stack.db is
// system-scoped and would hide a tenant-scoped read.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { TenantHandlers } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenant } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import {
  createTierEngineFeature,
  createTierResolver,
  TierAssignmentSources,
  type TierMap,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type EffectiveFeaturesResolver,
  type FeatureDefinition,
  findTierResolverUsage,
  isTierResolverPlugin,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
  type TierResolverPlugin,
} from "@cosmicdrift/kumiko-framework/engine";
import { CACHE_SYNC_TOPICS } from "@cosmicdrift/kumiko-framework/redis";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import {
  colleagueOf,
  expectErrorIncludes,
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
  waitFor,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  createTestDb,
  setupTestStack,
  type TestDb,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";

type Caps = { readonly maxItems: number };
type Tier = "free" | "pro" | "business";

const TIER_MAP: TierMap<Caps> = {
  free: { features: [], caps: { maxItems: 1 } },
  pro: { features: ["feat-pro"], caps: { maxItems: 5 } },
  business: { features: ["feat-pro", "feat-business"], caps: { maxItems: 20 } },
};
const TRIAL_HOURS = 30 * 24;

const tierResolverOptions = {
  capsForTier: (tier: Tier) => TIER_MAP[tier]?.caps ?? { maxItems: 0 },
  isTierName: (value: string): value is Tier => value in TIER_MAP,
  defaultTier: "free",
} as const;
const { resolveTier, resolveTierCaps } = createTierResolver<Tier, Caps>(tierResolverOptions);

const featProFeature = defineFeature("feat-pro", (r) => {
  r.toggleable({ default: false });
  r.queryHandler({
    name: "ping",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ ok: true }),
  });
});

const capsProbeFeature = defineFeature("resolver-probe", (r) => {
  r.queryHandler({
    name: "resolved-caps",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (_query, ctx) => resolveTierCaps(ctx.db),
  });
});

const composeTierFeatures = () =>
  composeFeatures(
    [
      createTierEngineFeature({
        tierMap: TIER_MAP,
        defaultTier: "free",
        trial: { tier: "pro", durationHours: TRIAL_HOURS },
      }),
      featProFeature,
      capsProbeFeature,
    ],
    { includeBundled: true },
  );

function pluginOf(features: readonly FeatureDefinition[]): TierResolverPlugin {
  const usage = findTierResolverUsage(features);
  if (!usage || !isTierResolverPlugin(usage.options)) {
    throw new Error("setup failure: no tier-resolver plugin registered");
  }
  return usage.options;
}

// A feature instance that is not mounted: its cache only knows what preload and bus bring in.
const unmountedPlugin = () =>
  pluginOf([createTierEngineFeature({ tierMap: TIER_MAP, defaultTier: "free" })]);

const newOperator = () => userOfNewTenant(["SystemAdmin", "TenantAdmin"]);

async function assignmentOf(operator: SessionUser, on: TestStack = stack) {
  const { rows } = await on.http.queryOk<{
    rows: readonly { id: string; version: number; tier: string }[];
  }>("tier-engine:query:tier-assignment:list", {}, operator);
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows[0];
}

const createAssignment = (operator: SessionUser, tier: Tier, on: TestStack = stack) =>
  on.http.writeOk("tier-engine:write:tier-assignment:create", { tier }, operator);

async function assignmentUpdate(operator: SessionUser, changes: object, on: TestStack = stack) {
  const row = await assignmentOf(operator, on);
  return { id: row?.id, version: row?.version, changes };
}

const setTenantTier = (tenantId: TenantId, tier: Tier, on: TestStack = stack) =>
  on.http.writeOk("tier-engine:write:set-tenant-tier", { tenantId, tier }, newOperator());

const features = composeTierFeatures();
const stack = setupTestStackForSuite(() => ({ features, cacheSync: true }));
beforeAll(() => unsafePushTables(stack.db, { tenant_secrets: tenantSecretsTable }));

const buildResolver = (plugin: TierResolverPlugin, cacheSync = stack.cacheSync) =>
  plugin.build({ db: stack.unscopedDb, registry: stack.registry, cacheSync });

const hasPro = (resolver: EffectiveFeaturesResolver, tenantId: TenantId) =>
  resolver(tenantId).has("feat-pro");

async function newSignup(): Promise<SessionUser> {
  const operator = newOperator();
  const { tenantId } = operator;
  await seedTenant(stack.db, { id: tenantId, key: `trial-${tenantId}`, name: "Trial" });
  return operator;
}

const signupHoursAgo = (hours: number) =>
  writtenAt(getTemporal().Now.instant().subtract({ hours }), newSignup);

describe("feature resolver", () => {
  test("the boot preload gives every tenant the features of its own tier", async () => {
    const pro = newOperator();
    const free = newOperator();
    await createAssignment(pro, "pro");
    await createAssignment(free, "free");

    const resolver = await buildResolver(unmountedPlugin());
    expect(hasPro(resolver, pro.tenantId)).toBe(true);
    expect(hasPro(resolver, free.tenantId)).toBe(false);
  });

  // A stale upgrade is the case that the fallback on a cache miss does not rescue.
  test.each([
    [
      "tier-assignment:update",
      async (operator: SessionUser) => {
        await stack.http.writeOk(
          "tier-engine:write:tier-assignment:update",
          await assignmentUpdate(operator, { tier: "pro" }),
          operator,
        );
      },
    ],
    [
      "set-tenant-tier",
      async ({ tenantId }: SessionUser) => {
        await setTenantTier(tenantId, "pro");
      },
    ],
  ])("%s takes effect in the resolver immediately", async (_handler, upgrade) => {
    const operator = newOperator();
    await createAssignment(operator, "free");
    const resolver = await buildResolver(pluginOf(features));
    expect(hasPro(resolver, operator.tenantId)).toBe(false);

    await upgrade(operator);
    expect(hasPro(resolver, operator.tenantId)).toBe(true);
  });

  test("the system tenant gets the features of all tiers and the always-on ones", async () => {
    const resolver = await buildResolver(unmountedPlugin());
    expect([...resolver(SYSTEM_TENANT_ID)]).toEqual(
      expect.arrayContaining(["feat-pro", "feat-business", "tenant"]),
    );
  });

  test("a bus message brings in a tier assigned on another pod", async () => {
    const { tenantId } = newOperator();
    const resolver = await buildResolver(unmountedPlugin());
    expect(hasPro(resolver, tenantId)).toBe(false);

    await setTenantTier(tenantId, "pro");
    stack.cacheSync.publish(CACHE_SYNC_TOPICS.tierAssignment, { tenantId });
    await waitFor(async () => hasPro(resolver, tenantId));
  });

  test("a resync keeps the assigned tiers and picks up missed assignments", async () => {
    const preloaded = newOperator();
    const missed = newOperator();
    await setTenantTier(preloaded.tenantId, "pro");
    const resyncListeners: Array<() => void> = [];
    // Bus messages are cut off, so only the resync can bring in the assignment written below.
    const resolver = await buildResolver(unmountedPlugin(), {
      ...stack.cacheSync,
      subscribe: () => () => undefined,
      onResync: (listener) => {
        resyncListeners.push(listener);
        return () => undefined;
      },
    });
    expect(hasPro(resolver, preloaded.tenantId)).toBe(true);

    await setTenantTier(missed.tenantId, "pro");
    expect(hasPro(resolver, missed.tenantId)).toBe(false);
    for (const fireResync of resyncListeners) fireResync();

    await waitFor(async () => hasPro(resolver, missed.tenantId));
    expect(hasPro(resolver, preloaded.tenantId)).toBe(true);
  });
});

// The sync, boot-cached feature set sees neither fresh signups nor time passing, so the trial is
// an async gate that reads the tenant's creation time. seedTenant is the real signup path: no
// tier-assignment row and no postSave hook.
describe("trial gate", () => {
  test("opens exactly the trial tier's features for a fresh signup", async () => {
    const { tenantId } = await newSignup();
    const resolver = await buildResolver(pluginOf(features));

    expect(hasPro(resolver, tenantId)).toBe(false);
    expect(await resolver.trialGate?.(tenantId, "feat-pro")).toBe(true);
    expect(await resolver.trialGate?.(tenantId, "feat-business")).toBe(false);
  });

  test("closes after the trial period", async () => {
    const { tenantId } = await signupHoursAgo(TRIAL_HOURS + 24);
    const resolver = await buildResolver(pluginOf(features));
    expect(await resolver.trialGate?.(tenantId, "feat-pro")).toBe(false);
  });

  test("does not exist without the trial option", async () => {
    expect((await buildResolver(unmountedPlugin())).trialGate).toBeUndefined();
  });
});

describe("tier assignments", () => {
  test("set-tenant-tier writes the other tenant's stream with the operator as actor", async () => {
    const operator = newOperator();
    const { tenantId } = newOperator();
    await stack.http.writeOk(
      "tier-engine:write:set-tenant-tier",
      { tenantId, tier: "pro" },
      operator,
    );
    expect(await storedEvents(stack.db, { tenantId })).toEqual([
      expect.objectContaining({ createdBy: operator.id }),
    ]);
  });

  test("create with a tier outside the tierMap is rejected and stores nothing", async () => {
    const operator = newOperator();
    const err = await stack.http.writeErr(
      "tier-engine:write:tier-assignment:create",
      { tier: "platinum" },
      operator,
    );
    expectErrorIncludes(err, "validation_error");
    expectErrorIncludes(err, "invalid_value");
    expect(await assignmentOf(operator)).toBeUndefined();
  });

  test("update to a tier outside the tierMap is rejected and keeps the row", async () => {
    const operator = newOperator();
    await createAssignment(operator, "free");
    const err = await stack.http.writeErr(
      "tier-engine:write:tier-assignment:update",
      await assignmentUpdate(operator, { tier: "platinum" }),
      operator,
    );
    expectErrorIncludes(err, "invalid_value");
    expect((await assignmentOf(operator))?.tier).toBe("free");
  });

  test("update without a tier change passes the validation", async () => {
    const operator = newOperator();
    await createAssignment(operator, "free");
    await stack.http.writeOk(
      "tier-engine:write:tier-assignment:update",
      await assignmentUpdate(operator, { source: TierAssignmentSources.manual }),
      operator,
    );
  });

  test("a new tenant gets the default tier once, a later tenant update adds no row", async () => {
    const operator = newOperator();
    const { id } = await stack.http.writeOk<{ id: TenantId }>(
      TenantHandlers.create,
      { key: "default-tier", name: "Default tier" },
      operator,
    );
    // The row belongs to the new tenant, not to the caller's.
    const newTenantOperator = { ...operator, tenantId: id };
    const created = await assignmentOf(newTenantOperator);
    expect(created?.tier).toBe("free");

    await stack.http.writeOk(
      TenantHandlers.update,
      { id, version: 1, changes: { name: "Renamed" } },
      operator,
    );
    expect(await assignmentOf(newTenantOperator)).toEqual(created);
  });
});

describe("createTierResolver", () => {
  const dbOf = ({ tenantId }: SessionUser) => createTenantDb({ db: stack.db, tenantId });

  test("an unassigned tenant gets the default tier, not the tier of another tenant", async () => {
    const assigned = newOperator();
    const unassigned = newOperator();
    await createAssignment(assigned, "pro");

    expect(await resolveTier(dbOf(assigned))).toBe("pro");
    expect(await resolveTierCaps(dbOf(assigned))).toEqual({ maxItems: 5 });
    expect(await resolveTier(dbOf(unassigned))).toBe("free");
    expect(await resolveTierCaps(dbOf(unassigned))).toEqual({ maxItems: 1 });
  });

  test("a handler for plain tenant admins needs no escape hatch", async () => {
    const assigned = newOperator();
    await createAssignment(assigned, "pro");
    const capsFor = (user: SessionUser) =>
      stack.http.queryOk("resolver-probe:query:resolved-caps", {}, user);

    expect(await capsFor(colleagueOf(assigned, ["TenantAdmin"]))).toEqual({ maxItems: 5 });
    expect(await capsFor(userOfNewTenant())).toEqual({ maxItems: 1 });
  });

  const withTrial = (tierOrder: Tier[]) =>
    createTierResolver<Tier, Caps>({
      ...tierResolverOptions,
      trial: { tier: "pro", durationHours: TRIAL_HOURS, tierOrder },
    });
  const trialResolver = withTrial(["free", "pro"]);

  test("a fresh signup without an assignment is lifted to the trial tier", async () => {
    const db = dbOf(await newSignup());
    const state = await trialResolver.resolveTierState(db);
    expect(state).toMatchObject({ tier: "pro", storedTier: "free" });
    expect(state.trialEndsAtEpochMs).toBeGreaterThan(Date.now());
    expect(await trialResolver.resolveTierCaps(db)).toEqual({ maxItems: 5 });
  });

  // A tier outside tierOrder must not be lifted, the trial would downgrade it.
  test.each([
    ["on the trial tier", "pro"],
    ["on a tier outside tierOrder", "business"],
  ] as const)("a signup %s is not lifted", async (_case, tier) => {
    const signup = await newSignup();
    await createAssignment(signup, tier);
    expect(await trialResolver.resolveTierState(dbOf(signup))).toMatchObject({
      tier,
      trialEndsAtEpochMs: null,
    });
  });

  test.each([
    ["an expired trial", () => signupHoursAgo(TRIAL_HOURS + 1)],
    ["a tenant without a tenant row", async () => newOperator()],
  ])("%s stays on the default tier", async (_case, tenantOf) => {
    expect(await trialResolver.resolveTierState(dbOf(await tenantOf()))).toMatchObject({
      tier: "free",
      trialEndsAtEpochMs: null,
    });
  });

  test("a trial tier missing from tierOrder throws", () => {
    expect(() => withTrial(["free"])).toThrow("is not in trial.tierOrder");
  });
});

// Two stacks on one Redis namespace and one database stand in for two API pods.
describe("tier cache across instances", () => {
  let sharedDb: TestDb;
  let podA: TestStack;
  let podB: TestStack;

  async function bootPod(sharedRedisWith?: TestStack): Promise<TestStack> {
    const podFeatures = composeTierFeatures();
    // The resolver needs the stack's bus and db, which only exist after setup.
    let resolver: EffectiveFeaturesResolver | undefined;
    const pod = await setupTestStack({
      features: podFeatures,
      dbName: sharedDb.dbName,
      persistentDb: true,
      cacheSync: true,
      ...(sharedRedisWith && { sharedRedisWith }),
      effectiveFeatures: (tenantId) => {
        if (!resolver) throw new Error("resolver not built yet");
        return resolver(tenantId);
      },
    });
    await unsafePushTables(pod.db, { tenant_secrets: tenantSecretsTable });
    resolver = await pluginOf(podFeatures).build({
      db: pod.unscopedDb,
      registry: pod.registry,
      cacheSync: pod.cacheSync,
    });
    return pod;
  }

  beforeAll(async () => {
    sharedDb = await createTestDb({ applicationRole: true });
    podA = await bootPod();
    podB = await bootPod(podA);
  });

  afterAll(async () => {
    await podB.cleanup();
    await podA.cleanup();
    await sharedDb.cleanup();
  });

  const pingOnB = async (user: SessionUser) =>
    (await podB.http.queryWithHeaders("feat-pro:query:ping", {}, user, {})).status;

  test("set-tenant-tier on pod A upgrades, then downgrades, the tenant on pod B", async () => {
    const user = userOfNewTenant();
    expect(await pingOnB(user)).toBe(403);

    await setTenantTier(user.tenantId, "pro", podA);
    await waitFor(async () => (await pingOnB(user)) === 200);

    await setTenantTier(user.tenantId, "free", podA);
    await waitFor(async () => (await pingOnB(user)) === 403);
  });

  test("a tier-assignment update on pod A reaches pod B", async () => {
    const operator = newOperator();
    await createAssignment(operator, "free", podA);
    expect(await pingOnB(operator)).toBe(403);

    await podA.http.writeOk(
      "tier-engine:write:tier-assignment:update",
      await assignmentUpdate(operator, { tier: "pro" }, podA),
      operator,
    );
    await waitFor(async () => (await pingOnB(operator)) === 200);
  });
});
