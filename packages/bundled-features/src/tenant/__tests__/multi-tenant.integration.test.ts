// One person in two tenants: the tenant switcher, perTenant jobs, and what a disabled tenant
// disappears from.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  createSystemUser,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  emptyStackBeforeEachTest,
  expectSuccess,
  runJob,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { tenantTable } from "../schema/tenant.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";
import { tenantStage } from "./tenant-suite.ts";

const REPORT_JOB = "billing:job:monthly-report";
const reportedTenants: TenantId[] = [];
const billingFeature = defineFeature("billing", (r) => {
  r.job({
    name: "monthlyReport",
    trigger: { manual: true },
    perTenant: true,
    handler: async (_payload, ctx) => {
      reportedTenants.push((ctx["systemUser"] as SessionUser).tenantId);
    },
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [...identityFeatures(), billingFeature],
  authConfig: { membershipQuery: TenantQueries.memberships },
  jobs: { consumerLane: "worker" },
}));
const { rowsOf } = tenantStage(stack);
emptyStackBeforeEachTest(stack);

const { systemAdmin } = TestUsers;
const acme = { id: testTenantId(1), key: "acme", name: "ACME" };
const beta = { id: testTenantId(2), key: "beta", name: "Beta Inc" };
const user = createTestUser({ id: 10 });

// addMember across tenants is reserved for the system context, which exists in-process only.
const addMember = async (userId: string, tenantId: TenantId, role: string) =>
  expectSuccess(
    await stack.dispatcher.write(
      TenantHandlers.addMember,
      { userId, tenantId, roles: [role] },
      createSystemUser(systemAdmin.tenantId, ["SystemAdmin"]),
    ),
  );

beforeEach(async () => {
  for (const tenant of [acme, beta]) {
    await stack.http.writeOk(TenantHandlers.create, tenant, systemAdmin);
  }
  await addMember(user.id, acme.id, "Admin");
  await addMember(user.id, beta.id, "Viewer");
});

type Membership = {
  readonly tenantId: TenantId;
  readonly roles: readonly string[];
  readonly tenantName?: string;
  readonly tenantKey?: string;
};
const membershipsOf = async (userId: string) => {
  const payload = { userId };
  const { memberships } = TenantQueries;
  const rows = await stack.http.queryOk<readonly Membership[]>(memberships, payload, systemAdmin);
  const inOrder = [...rows].sort((left, right) => left.tenantId.localeCompare(right.tenantId));
  return inOrder.map(({ tenantId, roles, tenantName, tenantKey }) => ({
    tenantId,
    roles,
    tenantName,
    tenantKey,
  }));
};
const inTenant = ({ id, key, name }: typeof acme, role: string) => ({
  tenantId: id,
  roles: [role],
  tenantName: name,
  tenantKey: key,
});

type Switcher = {
  readonly tenants: readonly { tenantId: TenantId; name: string; key: string }[];
  readonly activeTenantId: TenantId;
};
const authRequest = async (method: string, path: string, body?: object) => {
  const Authorization = `Bearer ${await stack.jwt.sign(user)}`;
  return stack.http.raw(method, `/api/auth/${path}`, body, { Authorization });
};
async function switcher(): Promise<Switcher> {
  const response = await authRequest("GET", "tenants");
  expect(response.status).toBe(200);
  return response.json();
}
const switchTo = (tenantId: TenantId) => authRequest("POST", "switch-tenant", { tenantId });
const activeTenants = async () => {
  const { activeTenantIds } = TenantQueries;
  const ids = await stack.http.queryOk<readonly TenantId[]>(activeTenantIds, {}, systemAdmin);
  return [...ids].sort();
};

describe("a member of two tenants", () => {
  test("the tenants keep the ids they were created with", async () => {
    const rows = await rowsOf(tenantTable);
    expect(rows.map(({ id, key, name }) => ({ id, key, name }))).toContainEqual(acme);
    expect(rows.map(({ id, key, name }) => ({ id, key, name }))).toContainEqual(beta);
    expect(rows).toHaveLength(2);
  });

  test("memberships lists both, with the roles, name and key of each", async () => {
    const both = [inTenant(acme, "Admin"), inTenant(beta, "Viewer")];
    expect(await membershipsOf(user.id)).toEqual(both);
  });

  test("GET /auth/tenants lists both with the labels of the switcher", async () => {
    const { tenants, activeTenantId } = await switcher();
    expect(activeTenantId).toBe(acme.id);
    expect(tenants).toHaveLength(2);
    for (const { id: tenantId, name, key } of [acme, beta]) {
      expect(tenants).toContainEqual(expect.objectContaining({ tenantId, name, key }));
    }
  });

  test("POST /auth/switch-tenant issues a token for the other tenant", async () => {
    const response = await switchTo(beta.id);
    expect(response.status).toBe(200);
    const body: { token?: string } = await response.json();
    expect(body).toMatchObject({ tenantId: beta.id, roles: ["Viewer"] });
    expect(body.token).toBeDefined();
  });

  test("switching to a tenant without membership is rejected", async () => {
    expect((await switchTo(testTenantId(999))).status).toBe(403);
  });

  // One IN-batch for all tenants: each membership keeps ITS tenant, and one without a tenant row
  // stays listed, or its user would be locked out of the login.
  test("a membership whose tenant row is missing stays listed without a name", async () => {
    const { id } = createTestUser({ id: 20 });
    const drifted = testTenantId(777);
    for (const tenantId of [acme.id, beta.id, drifted]) await addMember(id, tenantId, "Viewer");
    expect(await membershipsOf(id)).toEqual([
      inTenant(acme, "Viewer"),
      inTenant(beta, "Viewer"),
      { tenantId: drifted, roles: ["Viewer"], tenantName: undefined, tenantKey: undefined },
    ]);
  });
});

test("a perTenant job runs once per active tenant, as that tenant's system user", async () => {
  reportedTenants.length = 0;
  await runJob(stack, REPORT_JOB);
  expect(reportedTenants.sort()).toEqual([acme.id, beta.id]);
});

describe("a disabled tenant", () => {
  const disableBeta = () =>
    stack.http.writeOk(TenantHandlers.disable, { id: beta.id }, systemAdmin);

  test("leaves the memberships, the switcher, switch-tenant and the active tenants", async () => {
    await disableBeta();
    expect(await membershipsOf(user.id)).toEqual([inTenant(acme, "Admin")]);
    expect((await switcher()).tenants.map(({ tenantId }) => tenantId)).toEqual([acme.id]);
    expect((await switchTo(beta.id)).status).toBe(403);
    expect(await activeTenants()).toEqual([acme.id]);
  });

  test("is back in all of them once enabled", async () => {
    await disableBeta();
    await stack.http.writeOk(TenantHandlers.enable, { id: beta.id }, systemAdmin);
    expect(await membershipsOf(user.id)).toHaveLength(2);
    expect((await switchTo(beta.id)).status).toBe(200);
    expect(await activeTenants()).toEqual([acme.id, beta.id]);
  });
});
