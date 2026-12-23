import { beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  EXT_EXTERNAL_RESOURCE,
  EXT_TENANT_DATA,
  type FeatureDefinition,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantDataHookCtx,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  createTestEnvelopeCipher,
  resetTestTables,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createSessionsFeature } from "../../sessions/index.ts";
import { userSessionTable } from "../../sessions/schema/user-session.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership, updateTenantViaEventStore } from "../../tenant/testing.ts";
import { TenantHandlers, TenantQueries } from "../../tenant/web/constants.ts";
import { createUserFeature } from "../../user/feature.ts";
import {
  DESTRUCTION_STAGE_MIN_SLICE_MS,
  DESTRUCTION_STAGE_TICK_BUDGET_MS,
  TENANT_AGGREGATE_TYPE,
  TENANT_DESTRUCTION_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_STARTED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN,
  TENANT_DESTRUCTION_STARTED_EVENT_QN,
} from "../constants.ts";
import { resolveTenantLifecycleGate, TenantLifecycleHandlers } from "../index.ts";
import {
  GATE_CACHE_MAX_ENTRIES,
  resetTenantLifecycleGateCacheForTests,
  TEARDOWN_GATE_SETTLE_MS,
  tenantLifecycleGateCacheSizeForTests,
} from "../lifecycle-gate.ts";
import { runNextDestructionStage, runTenantDestructionSweep } from "../run-tenant-destroy.ts";

const REQUEST = TenantLifecycleHandlers.requestDestruction;
const CANCEL = TenantLifecycleHandlers.cancelDestruction;
const SET_PROFILE = "compliance-profiles:write:set-profile";
const tenantAdmin = TestUsers.admin;

// "database" wires the gate by hand, "none" leaves buildServer to derive it from the mounted
// provider.
function lifecycleStack(
  extraFeatures: FeatureDefinition[],
  gate: "database" | "alwaysActive" | "none",
): TestStack {
  const built: TestStack = setupTestStackForSuite(() => {
    const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
    const resolveTenantLifecycleStatus = async (tenantId: TenantId) => {
      if (gate === "alwaysActive") return { status: "active" as const };
      const current = await resolveTenantLifecycleGate(built.db, tenantId);
      return current ? { status: current.status } : null;
    };

    return {
      features: [...tenantLifecycleFeatures(), ...extraFeatures],
      extraContext: {
        configResolver: createConfigResolver({ cipher: encryption }),
        configEncryption: encryption,
      },
      ...(gate !== "none" && {
        authConfig: {
          resolveTenantLifecycleStatus,
        } as import("@cosmicdrift/kumiko-framework/api").AuthRoutesConfig,
      }),
    };
  });
  return built;
}

const authFeatures = () => [
  createUserFeature(),
  createAuthFoundationFeature(),
  createSessionsFeature(),
];
const ALL_TABLES = [
  tenantTable,
  tenantComplianceProfileTable,
  userSessionTable,
  tenantMembershipsTable,
  eventsTable,
];
const TENANT_TABLES = [tenantTable, tenantComplianceProfileTable, eventsTable];

const stack = lifecycleStack(authFeatures(), "database");

async function resetStack(target: TestStack, tables = ALL_TABLES): Promise<void> {
  target.events.reset();
  // resetTestTables wipes rows via raw SQL, not through the write handlers
  // that invalidate the lifecycle-gate cache — clear it too, or a later test
  // reusing tenantAdmin.tenantId reads an earlier test's cached status.
  resetTenantLifecycleGateCacheForTests();
  await resetTestTables(target.db, tables);
}

beforeEach(() => resetStack(stack));

async function seedTenant(
  target: TestStack = stack,
  id: TenantId = tenantAdmin.tenantId,
  key = "acme",
): Promise<void> {
  await target.http.writeOk(
    TenantHandlers.create,
    { id, key, name: "ACME Corp" },
    TestUsers.systemAdmin,
  );
  await target.http.writeOk(
    SET_PROFILE,
    { profileKey: "eu-dsgvo" },
    { ...tenantAdmin, tenantId: id },
  );
}

async function statusOf(target: TestStack, id: TenantId = tenantAdmin.tenantId): Promise<unknown> {
  const rows = await selectMany(target.db, tenantTable, { id });
  return rows[0]?.["status"];
}

const eventsOfTenant = (target: TestStack) =>
  selectMany(target.db, eventsTable, { aggregateId: tenantAdmin.tenantId });

async function appDataEventCounter(target: TestStack) {
  const events = await eventsOfTenant(target);
  return (type: string) =>
    events.filter(
      (e) =>
        e["type"] === type && (e["payload"] as Record<string, unknown>)["stage"] === "app-data",
    );
}

// Comfortably past any compliance profile's grace period, so the sweep's
// first loop flips destroyRequested -> destroying on the first tick.
async function sweepUntilSettled(target: TestStack, maxTicks: number): Promise<unknown> {
  const farFuture = getTemporal()
    .Now.instant()
    .add({ hours: 24 * 3650 });
  let status: unknown;
  for (let i = 0; i < maxTicks; i++) {
    await runTenantDestructionSweep({ db: target.db, registry: target.registry, now: farFuture });
    status = await statusOf(target);
    if (status === "destroyed" || status === "destroyFailed") break;
  }
  return status;
}

const requestDestruction = (target: TestStack = stack, user: SessionUser = tenantAdmin) =>
  target.http.writeOk<{ status: string; gracePeriodEnd: string }>(REQUEST, {}, user);
const cancelDestruction = (target: TestStack = stack, user: SessionUser = tenantAdmin) =>
  target.http.writeOk<{ status: string }>(CANCEL, {}, user);
const queryMe = (target: TestStack = stack) => target.http.query(TenantQueries.me, {}, tenantAdmin);

describe("tenant-lifecycle :: request / cancel / 410 gate", () => {
  test("request destruction sets destroyRequested + grace", async () => {
    await seedTenant();
    const result = await requestDestruction();
    expect(result.status).toBe("destroyRequested");
    expect(result.gracePeriodEnd).toBeTruthy();
    expect(await statusOf(stack)).toBe("destroyRequested");
  });

  test("API returns 410 after destruction requested", async () => {
    await seedTenant();
    await requestDestruction();
    expect((await queryMe()).status).toBe(410);
  });

  test("cancel within grace restores active tenant", async () => {
    await seedTenant();
    await requestDestruction();
    expect((await cancelDestruction()).status).toBe("active");

    const me = await stack.http.queryOk(TenantQueries.me, {}, tenantAdmin);
    expect(me).not.toBeNull();
  });

  test("cancel after grace expired returns grace_period_expired", async () => {
    await seedTenant();
    await stack.http.writeOk(
      SET_PROFILE,
      {
        profileKey: "eu-dsgvo",
        override: JSON.stringify({ tenantDestroyGracePeriod: { hours: 0 } }),
      },
      tenantAdmin,
    );
    await requestDestruction();

    const err = await stack.http.writeErr(CANCEL, {}, tenantAdmin);
    expect(err.httpStatus).toBe(422);
    expect((err.details as { reason?: string } | undefined)?.reason).toBe("grace_period_expired");
  });

  test("non-admin cannot request destruction", async () => {
    await seedTenant();
    const member = createTestUser({ id: 99, roles: ["Member"] });
    const err = await stack.http.writeErr(REQUEST, {}, member);
    expect(err.httpStatus).toBe(403);
  });

  test("a TenantAdmin without Admin can request and cancel destruction", async () => {
    await seedTenant();
    const tenantAdminOnly = createTestUser({
      id: 98,
      tenantId: tenantAdmin.tenantId,
      roles: ["TenantAdmin"],
    });
    await requestDestruction(stack, tenantAdminOnly);
    expect((await cancelDestruction(stack, tenantAdminOnly)).status).toBe("active");
  });

  test("authenticated read against an unseeded tenant doesn't 500 on a missing read_tenants table", async () => {
    expect((await queryMe()).status).toBe(200);
  });
});

function createPoisonTenantDataFeature() {
  return defineFeature("test-poison-tenant-data", (r) => {
    r.requires({ features: ["tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: "poison-pill",
      destroy: async () => {
        throw new Error("poison-pill");
      },
    });
  });
}

describe("tenant-lifecycle :: gate cache is bounded", () => {
  test("many unknown tenant ids do not grow the cache past its cap", async () => {
    await seedTenant();
    const unknownIdCount = GATE_CACHE_MAX_ENTRIES + 300;
    const batchSize = 100;
    for (let start = 0; start < unknownIdCount; start += batchSize) {
      const batch = Array.from({ length: batchSize }, () => crypto.randomUUID() as TenantId);
      const gates = await Promise.all(batch.map((id) => resolveTenantLifecycleGate(stack.db, id)));
      expect(gates.every((gate) => gate === null)).toBe(true);
    }
    expect(tenantLifecycleGateCacheSizeForTests()).toBeLessThanOrEqual(GATE_CACHE_MAX_ENTRIES);

    const gate = await resolveTenantLifecycleGate(stack.db, tenantAdmin.tenantId);
    expect(gate?.status).toBe("active");
  });
});

describe("tenant-lifecycle :: pipeline abandon / destroyFailed", () => {
  const poisonStack = lifecycleStack([createPoisonTenantDataFeature()], "database");

  beforeEach(() => resetStack(poisonStack, TENANT_TABLES));

  async function seedDestroyingTenant(): Promise<void> {
    await seedTenant(poisonStack);
    const now = getTemporal().Now.instant();
    await updateTenantViaEventStore(poisonStack.db, tenantAdmin.tenantId, {
      status: "destroying",
      destroyStartedAt: now,
    });
    await append(poisonStack.db, {
      aggregateId: tenantAdmin.tenantId,
      aggregateType: TENANT_AGGREGATE_TYPE,
      tenantId: SYSTEM_TENANT_ID,
      expectedVersion:
        (await loadAggregate(poisonStack.db, tenantAdmin.tenantId, SYSTEM_TENANT_ID)).at(-1)
          ?.version ?? 0,
      type: TENANT_DESTRUCTION_STARTED_EVENT_QN,
      payload: { startedAt: now.toString() },
      metadata: { userId: "system", requestId: "test:destruction-started" },
    });
  }

  async function runStagesUntilHaltedOrDone(): Promise<boolean> {
    for (let i = 0; i < 12; i++) {
      const result = await runNextDestructionStage({
        db: poisonStack.db,
        registry: poisonStack.registry,
        tenantId: tenantAdmin.tenantId,
      });
      if (result.halted) return true;
      if (result.done) break;
    }
    return false;
  }

  test("abandoned app-data stage halts pipeline as destroyFailed without tombstone", async () => {
    await seedDestroyingTenant();
    expect(await runStagesUntilHaltedOrDone()).toBe(true);

    const rows = await selectMany(poisonStack.db, tenantTable, { id: tenantAdmin.tenantId });
    expect(rows[0]?.["status"]).toBe("destroyFailed");
    expect(rows[0]?.["destroyedAt"]).toBeNull();

    const events = await eventsOfTenant(poisonStack);
    expect(events.some((e) => e["type"] === TENANT_DESTRUCTION_FAILED_EVENT_QN)).toBe(true);
    expect(events.some((e) => String(e["type"]).includes("tenant-destruction-completed"))).toBe(
      false,
    );
  });

  test("destroyFailed tenant returns 410 on API", async () => {
    await seedDestroyingTenant();
    await runStagesUntilHaltedOrDone();
    expect((await queryMe(poisonStack)).status).toBe(410);
  });
});

describe("tenant-lifecycle :: batch cancel exemption", () => {
  test("cancel via /api/batch during grace succeeds", async () => {
    await seedTenant();
    await requestDestruction();
    const res = await stack.http.batch([{ type: CANCEL, payload: {} }], tenantAdmin);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      isSuccess: boolean;
      results: Array<{ isSuccess: boolean }>;
    };
    expect(body.isSuccess).toBe(true);
    expect(body.results[0]?.isSuccess).toBe(true);
    expect(await statusOf(stack)).toBe("active");
  });

  test("batch mixing cancel with another command is NOT exempt (410)", async () => {
    await seedTenant();
    await requestDestruction();
    const res = await stack.http.batch(
      [
        { type: CANCEL, payload: {} },
        { type: SET_PROFILE, payload: { profileKey: "de-hr-dsgvo-hgb" } },
      ],
      tenantAdmin,
    );
    expect(res.status).toBe(410);

    // Neither command ran — the tenant is still destroyRequested, not
    // cancelled back to active.
    expect(await statusOf(stack)).toBe("destroyRequested");
  });
});

describe("tenant-lifecycle :: full sweep pipeline", () => {
  test("runTenantDestructionSweep drives destroyRequested -> destroyed, memberships forgotten", async () => {
    await seedTenant();
    const membership = await seedTenantMembership(stack.db, {
      userId: TestUsers.user.id,
      tenantId: tenantAdmin.tenantId,
      roles: ["User"],
    });
    await requestDestruction();

    expect(await sweepUntilSettled(stack, 20)).toBe("destroyed");

    const memberships = await selectMany(stack.db, tenantMembershipsTable, {
      tenantId: tenantAdmin.tenantId,
    });
    expect(memberships).toHaveLength(0);

    // Discriminates the fix from a raw deleteMany bypass — both empty the
    // projection table, but only forget() through the executor leaves an
    // event on the membership's own aggregate stream (rebuild-safe erasure).
    const membershipEvents = await loadAggregate(stack.db, membership.id, tenantAdmin.tenantId);
    expect(membershipEvents.some((e) => e.type === "tenant-membership.forgotten")).toBe(true);

    // Gate resolves the fresh status too — proves the cache was invalidated
    // through every status transition, not just the final one.
    const gate = await resolveTenantLifecycleGate(stack.db, tenantAdmin.tenantId);
    expect(gate?.status).toBe("destroyed");
  });
});

// One tenantId is set here per-test right before the sweep call — the hook
// throws only for that tenant, letting a single stack exercise "one tenant's
// destroy-hook fails, does that stall every OTHER destroying tenant's sweep
// progress in the same tick?" without a second full stack.
let selectivePoisonTargetTenantId: TenantId | null = null;
const deadlinesSeenByHook: { readonly deadlineAt: number; readonly calledAt: number }[] = [];

function createSelectivePoisonTenantDataFeature() {
  return defineFeature("test-selective-poison-tenant-data", (r) => {
    r.requires({ features: ["tenant-lifecycle"] });
    // EXT_EXTERNAL_RESOURCE — the pipeline's FIRST stage — so the poison
    // fires on the very first sweep tick instead of several stages in.
    r.applyExtension({
      name: EXT_EXTERNAL_RESOURCE,
      entity: "selective-poison-pill",
      destroyTenant: async (tenantId: TenantId, hookCtx) => {
        if (hookCtx.deadlineAt !== undefined) {
          deadlinesSeenByHook.push({ deadlineAt: hookCtx.deadlineAt, calledAt: Date.now() });
        }
        if (tenantId === selectivePoisonTargetTenantId) {
          throw new Error("selective-poison");
        }
      },
    });
  });
}

describe("tenant-lifecycle :: sweep waits for the gate to settle", () => {
  test("a tenant whose grace just ended is only swept after TEARDOWN_GATE_SETTLE_MS", async () => {
    await seedTenant();
    const requested = await requestDestruction();
    const graceEnd = getTemporal().Instant.from(requested.gracePeriodEnd);
    const sweepAt = (now: typeof graceEnd) =>
      runTenantDestructionSweep({ db: stack.db, registry: stack.registry, now });

    const early = await sweepAt(graceEnd.add({ seconds: 1 }));
    expect(early.triggered).toBe(0);
    expect(await statusOf(stack)).toBe("destroyRequested");

    const settled = await sweepAt(graceEnd.add({ milliseconds: TEARDOWN_GATE_SETTLE_MS }));
    expect(settled.triggered).toBe(1);
    expect(await statusOf(stack)).toBe("destroying");
  });
});

describe("tenant-lifecycle :: sweep isolates one tenant's failure from another's progress", () => {
  const tenantA = tenantAdmin.tenantId; // poisoned
  const tenantB = testTenantId(9002); // healthy

  const isolationStack = lifecycleStack([createSelectivePoisonTenantDataFeature()], "none");

  beforeEach(() => resetStack(isolationStack, TENANT_TABLES));

  async function seedDestroyingTenant(id: TenantId): Promise<void> {
    await seedTenant(isolationStack, id, `acme-${id.slice(-4)}`);
    await updateTenantViaEventStore(isolationStack.db, id, { status: "destroying" });
  }

  const sweep = () =>
    runTenantDestructionSweep({ db: isolationStack.db, registry: isolationStack.registry });

  test("tenant A's poisoned destroy-hook does not block tenant B's sweep progress", async () => {
    selectivePoisonTargetTenantId = tenantA;
    deadlinesSeenByHook.length = 0;
    await seedDestroyingTenant(tenantA);
    await seedDestroyingTenant(tenantB);

    const result = await sweep();

    // A's first stage ("external-resources") throws every attempt — not
    // counted as advanced. B has no poison, so it does advance. If A's
    // failure aborted the sweep loop (the pre-fix behavior), B would never
    // be reached and this would be 0.
    expect(result.advanced).toBe(1);

    // still mid-pipeline, but progressed
    expect(await statusOf(isolationStack, tenantB)).toBe("destroying");
    const eventsB = await loadAggregate(isolationStack.db, tenantB, SYSTEM_TENANT_ID);
    expect(eventsB.some((e) => e.type.endsWith("tenant-destruction-stage-succeeded"))).toBe(true);
  });

  test("one sweep tick splits a single stage budget across the destroying tenants", async () => {
    selectivePoisonTargetTenantId = null;
    deadlinesSeenByHook.length = 0;
    await seedDestroyingTenant(tenantA);
    await seedDestroyingTenant(tenantB);

    await sweep();

    expect(deadlinesSeenByHook).toHaveLength(2);
    // Each slice starts when its tenant starts: a shared tick deadline would leave the second
    // tenant a shrinking or zero slice, and a slice above half the budget would let one tenant
    // consume the window.
    for (const { deadlineAt, calledAt } of deadlinesSeenByHook) {
      expect(deadlineAt - calledAt).toBeGreaterThan(0);
      expect(deadlineAt - calledAt).toBeLessThanOrEqual(DESTRUCTION_STAGE_TICK_BUDGET_MS / 2);
    }
  });

  test("with many destroying tenants every slice keeps the minimum", async () => {
    selectivePoisonTargetTenantId = null;
    deadlinesSeenByHook.length = 0;
    const tenantCount =
      Math.ceil(DESTRUCTION_STAGE_TICK_BUDGET_MS / DESTRUCTION_STAGE_MIN_SLICE_MS) + 5;
    for (let i = 0; i < tenantCount; i++) {
      await seedDestroyingTenant(testTenantId(9100 + i));
    }

    const startedAt = Date.now();
    await sweep();

    expect(deadlinesSeenByHook).toHaveLength(tenantCount);
    // An even split would give each tenant under the minimum and starve chunking hooks.
    for (const { deadlineAt } of deadlinesSeenByHook) {
      expect(deadlineAt).toBeGreaterThanOrEqual(startedAt + DESTRUCTION_STAGE_MIN_SLICE_MS);
    }
  });
});

// No authConfig here on purpose: buildServer derives the 410 gate from the
// mounted tenantLifecycleStatus provider. The last describe pins that an
// explicit auth.resolveTenantLifecycleStatus wins over the derived one.
describe("tenant-lifecycle :: 410 gate derived from the mounted provider", () => {
  const derivedStack = lifecycleStack(authFeatures(), "none");

  beforeEach(async () => {
    await resetStack(derivedStack);
    await seedTenant(derivedStack);
  });

  async function expectUnavailable(res: Response): Promise<void> {
    expect(res.status).toBe(410);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("tenant_unavailable");
  }

  async function requestAndForgetCachedGate(): Promise<void> {
    await requestDestruction(derivedStack);
    resetTenantLifecycleGateCacheForTests();
  }

  test("active tenant passes the gate", async () => {
    expect((await queryMe(derivedStack)).status).toBe(200);
  });

  test("destroyRequested tenant gets 410 tenant_unavailable without any hand-wiring", async () => {
    await requestAndForgetCachedGate();
    await expectUnavailable(await queryMe(derivedStack));
  });

  test("cancel-destruction stays exempt while destroyRequested", async () => {
    await requestAndForgetCachedGate();
    expect((await cancelDestruction(derivedStack)).status).toBe("active");
  });

  test("batch mixing cancel-destruction with another write gets 410", async () => {
    await requestAndForgetCachedGate();
    const res = await derivedStack.http.batch(
      [
        { type: CANCEL, payload: {} },
        { type: SET_PROFILE, payload: { profileKey: "eu-dsgvo" } },
      ],
      tenantAdmin,
    );
    await expectUnavailable(res);
  });

  test("destroying tenant has no cancel exemption", async () => {
    await updateTenantViaEventStore(derivedStack.db, tenantAdmin.tenantId, {
      status: "destroying",
    });
    resetTenantLifecycleGateCacheForTests();

    await expectUnavailable(await derivedStack.http.write(CANCEL, {}, tenantAdmin));
  });
});

describe("tenant-lifecycle :: explicit auth override beats the mounted provider", () => {
  const overrideStack = lifecycleStack(authFeatures(), "alwaysActive");

  beforeEach(async () => {
    await resetStack(overrideStack);
    await seedTenant(overrideStack);
  });

  test("override reporting active lets a destroyRequested tenant through (derived gate would 410)", async () => {
    await requestDestruction(overrideStack);
    resetTenantLifecycleGateCacheForTests();
    expect(await statusOf(overrideStack)).toBe("destroyRequested");
    expect((await queryMe(overrideStack)).status).toBe(200);
  });
});

describe("tenant-lifecycle :: resumable stages (done:false continuation)", () => {
  const PARTIAL_CALLS_BEFORE_DONE = 5;
  let hookCalls = 0;
  const seenDeadlines: Array<number | undefined> = [];

  const resumableFeature = defineFeature("test-resumable-tenant-data", (r) => {
    r.requires({ features: ["tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: "resumable",
      destroy: async (hookCtx: TenantDataHookCtx) => {
        hookCalls++;
        seenDeadlines.push(hookCtx.deadlineAt);
        return hookCalls <= PARTIAL_CALLS_BEFORE_DONE
          ? { done: false, processed: 1 }
          : { done: true };
      },
    });
  });

  const resumableStack = lifecycleStack([...authFeatures(), resumableFeature], "database");

  beforeEach(async () => {
    hookCalls = 0;
    seenDeadlines.length = 0;
    await resetStack(resumableStack);
  });

  test("a stage reporting done:false is resumed next tick without failed attempts", async () => {
    await seedTenant(resumableStack);
    await requestDestruction(resumableStack);

    expect(await sweepUntilSettled(resumableStack, 30)).toBe("destroyed");

    const events = await eventsOfTenant(resumableStack);
    const appDataEvents = await appDataEventCounter(resumableStack);
    expect(
      events.filter((e) => e["type"] === TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN),
    ).toHaveLength(0);
    expect(events.some((e) => e["type"] === TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN)).toBe(
      false,
    );
    expect(
      appDataEvents(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_QN).length,
    ).toBeGreaterThanOrEqual(PARTIAL_CALLS_BEFORE_DONE);
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_STARTED_EVENT_QN)).toHaveLength(1);
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN)).toHaveLength(1);
    expect(seenDeadlines.length).toBeGreaterThan(PARTIAL_CALLS_BEFORE_DONE);
    for (const deadline of seenDeadlines) expect(Number.isFinite(deadline)).toBe(true);
  });
});

describe("tenant-lifecycle :: stage tick without progress", () => {
  const STAGE_MAX_ATTEMPTS = 3;
  let hookCalls = 0;

  const stuckFeature = defineFeature("test-stuck-tenant-data", (r) => {
    r.requires({ features: ["tenant-lifecycle"] });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: "stuck",
      destroy: async () => {
        hookCalls++;
        return { done: false, processed: 0 };
      },
    });
  });

  const stuckStack = lifecycleStack([...authFeatures(), stuckFeature], "database");

  beforeEach(async () => {
    hookCalls = 0;
    await resetStack(stuckStack);
  });

  test("a hook reporting done:false with processed 0 is abandoned after maxAttempts", async () => {
    await seedTenant(stuckStack);
    await requestDestruction(stuckStack);

    expect(await sweepUntilSettled(stuckStack, 30)).toBe("destroyFailed");

    const appDataEvents = await appDataEventCounter(stuckStack);
    expect(hookCalls).toBe(STAGE_MAX_ATTEMPTS);
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN)).toHaveLength(
      STAGE_MAX_ATTEMPTS - 1,
    );
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN)).toHaveLength(1);
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_PROGRESSED_EVENT_QN)).toHaveLength(0);
    expect(appDataEvents(TENANT_DESTRUCTION_STAGE_SUCCEEDED_EVENT_QN)).toHaveLength(0);
  });
});
