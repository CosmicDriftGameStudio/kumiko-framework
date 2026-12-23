// Request, cancel and the 410 gate, under both ways an app gets the gate: `derived` leaves
// buildServer to take it from the mounted provider, `wired` passes its own
// auth.resolveTenantLifecycleStatus.

import { beforeEach, describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { resolveTenantLifecycleGate, TenantLifecycleHandlers } from "../index.ts";
import {
  GATE_CACHE_MAX_ENTRIES,
  resetTenantLifecycleGateCacheForTests,
  tenantLifecycleGateCacheSizeForTests,
} from "../lifecycle-gate.ts";
import { acmeId, destructionSuite, SET_PROFILE, tenantAdmin } from "./destruction-suite.ts";

const REQUEST = TenantLifecycleHandlers.requestDestruction;
const CANCEL = TenantLifecycleHandlers.cancelDestruction;

let wiredGateAlwaysActive = false;
const derived = destructionSuite();
const wired: typeof derived = destructionSuite({
  authConfig: {
    membershipQuery: "tenant-lifecycle:query:unused",
    resolveTenantLifecycleStatus: async (tenantId) => {
      if (wiredGateAlwaysActive) return { status: "active" };
      const gate = await resolveTenantLifecycleGate(wired.stack.db, tenantId);
      return gate ? { status: gate.status } : null;
    },
  },
});
const { stack } = wired;

beforeEach(() => {
  wiredGateAlwaysActive = false;
});

async function expectUnavailable(response: Response): Promise<void> {
  expect(response.status).toBe(410);
  expect(await response.json()).toMatchObject({ error: { code: "tenant_unavailable" } });
}

describe.each([
  ["derived", derived],
  ["wired", wired],
])("410 gate, %s", (_gate, app) => {
  test("an active tenant passes, a destroyRequested one gets 410 tenant_unavailable", async () => {
    await app.seedAcme();
    expect((await app.queryMe()).status).toBe(200);
    await app.requestDestruction();
    await expectUnavailable(await app.queryMe());
    resetTenantLifecycleGateCacheForTests();
    await expectUnavailable(await app.queryMe());
  });

  test("cancel within grace is exempt and restores the active tenant", async () => {
    await app.seedAcme();
    await app.requestDestruction();
    resetTenantLifecycleGateCacheForTests();
    expect((await app.cancelDestruction()).status).toBe("active");
    expect(await app.stack.http.queryOk(TenantQueries.me, {}, tenantAdmin)).not.toBeNull();
  });

  test("a batch mixing cancel with another write gets 410 and runs neither", async () => {
    await app.seedAcme();
    await app.requestDestruction();
    resetTenantLifecycleGateCacheForTests();
    const otherWrite = { type: SET_PROFILE, payload: { profileKey: "de-hr-dsgvo-hgb" } };
    const batch = [{ type: CANCEL, payload: {} }, otherWrite];
    await expectUnavailable(await app.stack.http.batch(batch, tenantAdmin));
    expect(await app.statusOf()).toBe("destroyRequested");
  });

  test("a batch of only cancel succeeds during grace", async () => {
    await app.seedAcme();
    await app.requestDestruction();
    const response = await app.stack.http.batch([{ type: CANCEL, payload: {} }], tenantAdmin);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ isSuccess: true, results: [{ isSuccess: true }] });
    expect(await app.statusOf()).toBe("active");
  });

  test("a destroying tenant has no cancel exemption", async () => {
    await app.seedAcme();
    await updateTenantViaEventStore(app.stack.db, acmeId, { status: "destroying" });
    resetTenantLifecycleGateCacheForTests();
    await expectUnavailable(await app.stack.http.write(CANCEL, {}, tenantAdmin));
  });

  test("a read for a tenant without a row passes instead of failing with 500", async () => {
    expect((await app.queryMe()).status).toBe(200);
  });
});

test("a wired gate reporting active wins over the mounted provider", async () => {
  wiredGateAlwaysActive = true;
  await wired.seedAcme();
  await wired.requestDestruction();
  resetTenantLifecycleGateCacheForTests();
  expect(await wired.statusOf()).toBe("destroyRequested");
  expect((await wired.queryMe()).status).toBe(200);
});

test("many unknown tenant ids do not grow the gate cache past its cap", async () => {
  await wired.seedAcme();
  const batchSize = 100;
  for (let asked = 0; asked < GATE_CACHE_MAX_ENTRIES + 300; asked += batchSize) {
    const ids = Array.from({ length: batchSize }, (): TenantId => crypto.randomUUID());
    const gates = await Promise.all(ids.map((id) => resolveTenantLifecycleGate(stack.db, id)));
    expect(gates.every((gate) => gate === null)).toBe(true);
  }
  expect(tenantLifecycleGateCacheSizeForTests()).toBeLessThanOrEqual(GATE_CACHE_MAX_ENTRIES);
  expect((await resolveTenantLifecycleGate(stack.db, acmeId))?.status).toBe("active");
});

describe("request and cancel", () => {
  beforeEach(() => wired.seedAcme());

  test("a request sets destroyRequested and the end of the grace period", async () => {
    const result = await wired.requestDestruction();
    expect(result.status).toBe("destroyRequested");
    expect(result.gracePeriodEnd).toBeTruthy();
    expect(await wired.statusOf()).toBe("destroyRequested");
  });

  test("cancel after the grace period returns grace_period_expired", async () => {
    const override = JSON.stringify({ tenantDestroyGracePeriod: { hours: 0 } });
    await stack.http.writeOk(SET_PROFILE, { profileKey: "eu-dsgvo", override }, tenantAdmin);
    await wired.requestDestruction();
    const error = await stack.http.writeErr(CANCEL, {}, tenantAdmin);
    expect(error).toMatchObject({ httpStatus: 422, details: { reason: "grace_period_expired" } });
  });

  test("a member cannot request destruction", async () => {
    const member = createTestUser({ id: 99, roles: ["Member"] });
    expect((await stack.http.writeErr(REQUEST, {}, member)).httpStatus).toBe(403);
  });

  test("a TenantAdmin without Admin can request and cancel", async () => {
    const admin = createTestUser({ id: 98, tenantId: acmeId, roles: ["TenantAdmin"] });
    await wired.requestDestruction(admin);
    expect((await wired.cancelDestruction(admin)).status).toBe("active");
  });
});
