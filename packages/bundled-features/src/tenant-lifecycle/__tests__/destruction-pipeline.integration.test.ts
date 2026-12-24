// How sweeps drive a tenant through the destruction stages: retries, pending hooks, abandoning,
// parallel sweeps and the time budget. No job runs here, every tick is an explicit sweep.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  defineFeature,
  EXT_EXTERNAL_RESOURCE,
  EXT_TENANT_DATA,
  SYSTEM_TENANT_ID,
  type TenantDestroyHookResult,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  DESTRUCTION_STAGE_MAX_PENDING_MS,
  DESTRUCTION_STAGE_MIN_SLICE_MS,
  DESTRUCTION_STAGE_TICK_BUDGET_MS,
  TENANT_AGGREGATE_TYPE,
  TENANT_DESTRUCTION_COMPLETED_EVENT_QN,
  TENANT_DESTRUCTION_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN,
  TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN,
  TENANT_DESTRUCTION_STARTED_EVENT_QN,
} from "../constants.ts";
import { resolveTenantLifecycleGate } from "../index.ts";
import { TEARDOWN_GATE_SETTLE_MS } from "../lifecycle-gate.ts";
import { runNextDestructionStage } from "../run-tenant-destroy.ts";
import { seedDestroyingTenant } from "../testing.ts";
import { acmeId, destructionSuite, farFuture } from "./destruction-suite.ts";

const STAGE_MAX_ATTEMPTS = 3;
const PENDING = { done: false, processed: 0, pending: true } as const;

// Each test sets what the app's two destroy hooks answer; `call` counts from 1.
type HookCall = { readonly call: number; readonly tenantId: TenantId };
type SeenHookCall = HookCall & { readonly deadlineAt: number; readonly calledAt: number };
let answerExternalHook: (hook: HookCall) => TenantDestroyHookResult;
let answerAppDataHook: (hook: HookCall) => TenantDestroyHookResult;
const externalCalls: SeenHookCall[] = [];
const appDataCalls: SeenHookCall[] = [];

function recordCall(
  calls: SeenHookCall[],
  tenantId: TenantId,
  deadlineAt: number | undefined,
): HookCall {
  const hook = { call: calls.length + 1, tenantId };
  calls.push({ ...hook, deadlineAt: deadlineAt ?? Number.NaN, calledAt: Date.now() });
  return hook;
}

const probeFeature = defineFeature("destroy-hook-probe", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.applyExtension({
    name: EXT_EXTERNAL_RESOURCE,
    entity: "remote-teardown",
    destroyTenant: async (tenantId: TenantId, { deadlineAt }) =>
      answerExternalHook(recordCall(externalCalls, tenantId, deadlineAt)),
  });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: "probe-data",
    destroy: async ({ tenantId, deadlineAt }) =>
      answerAppDataHook(recordCall(appDataCalls, tenantId, deadlineAt)),
  });
});

const suite = destructionSuite({ features: [probeFeature] });
const { stack, seedAcme, requestDestruction, statusOf, tenantRow, sweep, stageEvents } = suite;

beforeEach(() => {
  answerExternalHook = () => ({ done: true });
  answerAppDataHook = () => ({ done: true });
  externalCalls.length = 0;
  appDataCalls.length = 0;
});

describe("sweeps", () => {
  test("drive destroyRequested to destroyed and forget the memberships", async () => {
    await seedAcme();
    const membership = await seedTenantMembership(stack.db, {
      userId: TestUsers.user.id,
      tenantId: acmeId,
      roles: ["User"],
    });
    await requestDestruction();

    expect(await suite.sweepUntilSettled()).toBe("destroyed");
    expect(await suite.rowsOf(tenantMembershipsTable, { tenantId: acmeId })).toEqual([]);
    // Only forget() leaves this event, a raw deleteMany would let a rebuild resurrect the row.
    expect(await suite.eventTypesOf(membership.id)).toContain("tenant-membership.forgotten");
    // Without a cache reset: every status change invalidated the gate.
    expect((await resolveTenantLifecycleGate(stack.db, acmeId))?.status).toBe("destroyed");
  });

  test("start a tenant only TEARDOWN_GATE_SETTLE_MS after its grace period", async () => {
    await seedAcme();
    const graceEnd = getTemporal().Instant.from((await requestDestruction()).gracePeriodEnd);

    expect((await sweep(graceEnd.add({ seconds: 1 }))).triggered).toBe(0);
    expect(await statusOf()).toBe("destroyRequested");
    const settled = graceEnd.add({ milliseconds: TEARDOWN_GATE_SETTLE_MS });
    expect((await sweep(settled)).triggered).toBe(1);
    expect(await statusOf()).toBe("destroying");
  });

  test("running in parallel on one tenant never push it into destroyFailed", async () => {
    await seedAcme();
    await requestDestruction();
    const now = farFuture();
    for (let round = 0; round < 20; round++) {
      await Promise.all(Array.from({ length: 4 }, () => sweep(now)));
      if (["destroyed", "destroyFailed"].includes(String(await statusOf()))) break;
    }

    const types = await suite.eventTypesOf(acmeId);
    expect(types).not.toContain(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN);
    expect(types).not.toContain(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN);
    expect(types).not.toContain(TENANT_DESTRUCTION_FAILED_EVENT_QN);
    expect(types.filter((type) => type === TENANT_DESTRUCTION_STARTED_EVENT_QN)).toHaveLength(1);
    expect(await statusOf()).toBe("destroyed");
  });

  test("keep the tenant row at the stream version: edits apply, a rebuild agrees", async () => {
    const tenantId = await suite.createTenant("version-follows");
    await seedDestroyingTenant(stack, tenantId);
    expect((await tenantRow(tenantId))?.["version"]).toBe(await suite.streamVersion(tenantId));

    await runNextDestructionStage({ db: stack.db, registry: stack.registry, tenantId });
    const version = await suite.streamVersion(tenantId);
    expect(await tenantRow(tenantId)).toMatchObject({ status: "destroying", version });

    const rename = { id: tenantId, version, changes: { name: "Renamed GmbH" } };
    await stack.http.writeOk(TenantHandlers.update, rename, TestUsers.systemAdmin);
    const live = await tenantRow(tenantId);
    expect(live?.["version"]).toBe(await suite.streamVersion(tenantId));
    const { db, registry } = stack;
    await rebuildProjection("tenant:projection:tenant-entity", { db, registry });
    expect(await tenantRow(tenantId)).toEqual(live);
  });
});

describe("several destroying tenants in one sweep", () => {
  const otherId = testTenantId(9002);

  async function seedDestroying(...ids: TenantId[]): Promise<void> {
    for (const id of ids) {
      await seedAcme(id, `acme-${id.slice(-4)}`);
      await seedDestroyingTenant(stack, id);
    }
  }

  test("a tenant whose hook throws does not block the next one", async () => {
    answerExternalHook = ({ tenantId }) => {
      if (tenantId === acmeId) throw new Error("selective-poison");
      return { done: true };
    };
    await seedDestroying(acmeId, otherId);

    expect((await sweep()).advanced).toBe(1);
    expect(await statusOf(otherId)).toBe("destroying");
    expect((await stageEvents("external-resources", otherId)).succeeded).toHaveLength(1);
  });

  test("they split one stage budget, each slice starting with its tenant", async () => {
    await seedDestroying(acmeId, otherId);
    await sweep();

    expect(externalCalls).toHaveLength(2);
    for (const { deadlineAt, calledAt } of externalCalls) {
      expect(deadlineAt - calledAt).toBeGreaterThan(0);
      expect(deadlineAt - calledAt).toBeLessThanOrEqual(DESTRUCTION_STAGE_TICK_BUDGET_MS / 2);
    }
  });

  test("with many tenants every slice keeps the minimum an even split would undercut", async () => {
    const count = Math.ceil(DESTRUCTION_STAGE_TICK_BUDGET_MS / DESTRUCTION_STAGE_MIN_SLICE_MS) + 5;
    await seedDestroying(
      ...Array.from({ length: count }, (_, index) => testTenantId(9100 + index)),
    );
    const startedAt = Date.now();
    await sweep();

    expect(externalCalls).toHaveLength(count);
    for (const { deadlineAt } of externalCalls) {
      expect(deadlineAt).toBeGreaterThanOrEqual(startedAt + DESTRUCTION_STAGE_MIN_SLICE_MS);
    }
  });
});

describe("an app-data hook", () => {
  test("that keeps throwing ends in destroyFailed: no tombstone, API gives 410", async () => {
    answerAppDataHook = () => {
      throw new Error("poison-pill");
    };
    await seedAcme();
    await seedDestroyingTenant(stack, acmeId);
    let last: Awaited<ReturnType<typeof runNextDestructionStage>> = { done: false };
    for (let tick = 0; tick < 12 && !last.halted && !last.done; tick++) {
      last = await runNextDestructionStage({
        db: stack.db,
        registry: stack.registry,
        tenantId: acmeId,
      });
    }

    expect(last.halted).toBe(true);
    expect(await tenantRow()).toMatchObject({ status: "destroyFailed", destroyedAt: null });
    const types = await suite.eventTypesOf(acmeId);
    expect(types).toContain(TENANT_DESTRUCTION_FAILED_EVENT_QN);
    expect(types).not.toContain(TENANT_DESTRUCTION_COMPLETED_EVENT_QN);
    expect((await suite.queryMe()).status).toBe(410);
  });

  test("reporting done:false is resumed next tick without a failed attempt", async () => {
    const partialCalls = 5;
    answerAppDataHook = ({ call }) =>
      call <= partialCalls ? { done: false, processed: 1 } : { done: true };
    await seedAcme();
    await requestDestruction();

    expect(await suite.sweepUntilSettled()).toBe("destroyed");
    const types = await suite.eventTypesOf(acmeId);
    expect(types).not.toContain(TENANT_DESTRUCTION_STAGE_FAILED_EVENT_QN);
    expect(types).not.toContain(TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN);
    const { started, progressed, succeeded } = await stageEvents("app-data");
    expect([started.length, progressed.length, succeeded.length]).toEqual([1, partialCalls, 1]);
    expect(appDataCalls).toHaveLength(partialCalls + 1);
    expect(appDataCalls.every(({ deadlineAt }) => Number.isFinite(deadlineAt))).toBe(true);
  });

  test("reporting done:false with processed 0 is abandoned after its attempts", async () => {
    answerAppDataHook = () => ({ done: false, processed: 0 });
    await seedAcme();
    await requestDestruction();

    expect(await suite.sweepUntilSettled()).toBe("destroyFailed");
    expect(appDataCalls).toHaveLength(STAGE_MAX_ATTEMPTS);
    const events = await stageEvents("app-data");
    expect(events.failed).toHaveLength(STAGE_MAX_ATTEMPTS - 1);
    expect(events.abandoned).toHaveLength(1);
    expect([...events.progressed, ...events.succeeded]).toEqual([]);
  });
});

describe("a pending external hook", () => {
  const start = farFuture();

  beforeEach(async () => {
    await seedAcme();
    await requestDestruction();
  });

  async function sweepEvery(milliseconds: number): Promise<unknown> {
    for (let tick = 0; tick < 40; tick++) {
      await sweep(start.add({ milliseconds: tick * milliseconds }));
      const status = await statusOf();
      if (status === "destroyed" || status === "destroyFailed") return status;
    }
    return "unsettled";
  }

  test("uses up no attempt inside the window and finishes once it is done", async () => {
    const pendingTicks = STAGE_MAX_ATTEMPTS + 3;
    answerExternalHook = ({ call }) => (call <= pendingTicks ? PENDING : { done: true });

    const spacing = DESTRUCTION_STAGE_MAX_PENDING_MS / (pendingTicks + 2);
    expect(await sweepEvery(spacing)).toBe("destroyed");
    expect(externalCalls).toHaveLength(pendingTicks + 1);
    const events = await stageEvents("external-resources");
    expect(events.started).toHaveLength(1);
    expect(events.failed).toEqual([]);
    expect(events.progressed.map((payload) => payload["pending"])).toEqual(
      Array.from({ length: pendingTicks }, () => true),
    );
    expect(events.succeeded).toHaveLength(1);
  });

  test("does not lose its window to the time the app slept between two ticks", async () => {
    answerExternalHook = ({ call }) => (call <= 2 ? PENDING : { done: true });
    expect(await sweepEvery(24 * 3_600_000)).toBe("destroyed");
    expect((await stageEvents("external-resources")).failed).toEqual([]);
  });

  test("past the window fails each attempt and is abandoned", async () => {
    answerExternalHook = () => PENDING;
    expect(await sweepEvery(DESTRUCTION_STAGE_MAX_PENDING_MS + 60_000)).toBe("destroyFailed");

    const { started, failed, abandoned, succeeded } = await stageEvents("external-resources");
    expect(started).toHaveLength(STAGE_MAX_ATTEMPTS);
    expect(failed).toHaveLength(STAGE_MAX_ATTEMPTS - 1);
    expect(abandoned).toHaveLength(1);
    for (const { error } of [...failed, ...abandoned]) expect(error).toContain("still pending");
    expect(succeeded).toEqual([]);
  });

  test("given up by a sweep that then died is caught up by the next sweep", async () => {
    const stage = "external-resources";
    await append(stack.db, {
      aggregateId: acmeId,
      aggregateType: TENANT_AGGREGATE_TYPE,
      tenantId: SYSTEM_TENANT_ID,
      expectedVersion: await suite.streamVersion(acmeId),
      type: TENANT_DESTRUCTION_STAGE_ABANDONED_EVENT_QN,
      payload: { stage, attempts: STAGE_MAX_ATTEMPTS, error: "gave up" },
      metadata: { userId: "system", requestId: "test" },
    });

    expect(await sweepEvery(0)).toBe("destroyFailed");
    expect(externalCalls).toEqual([]);
    const failures = (await suite.eventsOf(acmeId)).filter(
      ({ type }) => type === TENANT_DESTRUCTION_FAILED_EVENT_QN,
    );
    expect(failures.map(({ payload }) => payload)).toEqual([
      { stage, error: "gave up", failedAt: expect.any(String) },
    ]);
  });
});
