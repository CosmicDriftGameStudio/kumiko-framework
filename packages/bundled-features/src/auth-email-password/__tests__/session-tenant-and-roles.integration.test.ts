// No sessions feature here: the membership refuses a blocked member, not a revoked session.

import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRowViaEventStore } from "@cosmicdrift/kumiko-testing/helpers";
import {
  type Account,
  type AccountOptions,
  storedAccount,
  storedTenant,
} from "../../__tests__/account-stage.ts";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { TenantHandlers, tenantMembershipsTable } from "../../tenant/index.ts";
import { seedTenantMembership, updateTenantViaEventStore } from "../../tenant/testing.ts";
import { resetTenantLifecycleGateCacheForTests } from "../../tenant-lifecycle/lifecycle-gate.ts";
import {
  createUserFeature,
  USER_STATUS,
  UserHandlers,
  UserQueries,
  userTable,
} from "../../user/index.ts";
import { softDeleteUserViaEventStore, updateUserViaEventStore } from "../../user/testing.ts";
import { AuthErrors } from "../web/constants.ts";
import { answerOf, authStackForSuite } from "./auth-stage.ts";

const { stack, login, signIn, switchTenant } = authStackForSuite({
  identity: [...tenantLifecycleFeatures(), createUserFeature()],
  // Without it a tenant switch cannot load the global roles.
  authConfig: { userQuery: UserQueries.findForAuth },
});

type Roles = string[];

/** Stored without the write handlers: that is how a rebuild brings back a reserved role. */
async function memberWith(globalRoles: Roles, ...memberships: Roles[]) {
  const account = await storedAccount(stack, { globalRoles, tenants: [] });
  const tenants: TenantId[] = memberships.map(() => crypto.randomUUID());
  for (const [index, tenantId] of tenants.entries()) {
    const membership = { userId: account.id, tenantId, roles: JSON.stringify(memberships[index]) };
    await seedRowViaEventStore(stack.db, tenantMembershipsTable, membership);
  }
  return { account, tenants };
}

const rolesIn = ({ tenantId, roles }: { tenantId: string; roles: string[] }) => ({
  tenantId,
  roles: roles.toSorted(),
});

describe("the roles of a session", () => {
  test.each<[string, Roles, Roles, Roles]>([
    ["global and membership roles together", ["SystemAdmin"], ["Admin"], ["Admin", "SystemAdmin"]],
    ["only the membership's without global ones", [], ["Admin"], ["Admin"]],
    [
      "a role held on both sides once",
      ["Admin", "SystemAdmin"],
      ["Admin", "User"],
      ["Admin", "SystemAdmin", "User"],
    ],
    ["no reserved role of a membership", [], ["SystemAdmin", "Admin"], ["Admin"]],
    [
      "a global role that a membership repeats",
      ["SystemAdmin"],
      ["SystemAdmin", "Admin"],
      ["Admin", "SystemAdmin"],
    ],
  ])("after a login are %s", async (_case, globalRoles, membership, roles) => {
    const { account, tenants } = await memberWith(globalRoles, membership);
    const [tenantId = ""] = tenants;
    const [stored] = await selectMany(stack.db, userTable, { id: account.id });
    expect(stored?.["roles"]).toEqual(globalRoles);

    expect(rolesIn((await signIn(account)).user)).toEqual({ tenantId, roles });
  });

  test.each<[string, Roles, Roles, Roles]>([
    [
      "the global role and those of the new tenant",
      ["SystemAdmin"],
      ["User"],
      ["SystemAdmin", "User"],
    ],
    ["only those of the new tenant without global ones", [], ["User"], ["User"]],
    ["no reserved role of the new membership", [], ["SystemAdmin", "User"], ["User"]],
  ])("after a tenant switch are %s", async (_case, globalRoles, membership, roles) => {
    const { account, tenants } = await memberWith(globalRoles, ["Admin"], membership);
    const [, target = ""] = tenants;

    const response = await switchTenant((await signIn(account)).token, target);

    expect(response.status).toBe(200);
    expect(rolesIn(await response.json())).toEqual({ tenantId: target, roles });
  });

  test("cannot be raised by a tenant admin or by the user", async () => {
    const admin = await storedAccount(stack, { roles: ["Admin"] });
    const user = await storedAccount(stack);
    const change = { id: user.id, version: 1, changes: { roles: ["SystemAdmin"] } };
    for (const caller of [admin, user]) {
      const response = await stack.http.write(UserHandlers.update, change, caller);
      expect(response.status).toBe(403);
      const details = { field: "roles", reason: "field_access_denied" };
      expect(await response.json()).toMatchObject({ error: { details } });
    }
  });
});

describe("the tenant of a session", () => {
  beforeEach(() => resetTenantLifecycleGateCacheForTests());

  async function memberOfTwo(options: AccountOptions = {}) {
    const first = await storedTenant(stack);
    const second = await storedTenant(stack);
    const account = await storedAccount(stack, { tenants: [first], ...options });
    const membership = { userId: account.id, tenantId: second, roles: ["Admin"] };
    await seedTenantMembership(stack.db, membership);
    return { account, first, second };
  }

  // Written past the handlers that would empty the gate's cache.
  async function setStatus(tenantId: TenantId, status: string): Promise<void> {
    await updateTenantViaEventStore(stack.db, tenantId, { status });
    resetTenantLifecycleGateCacheForTests();
  }

  const setLastActive = ({ id }: Account, lastActiveTenantId: TenantId) =>
    stack.http.writeOk(
      UserHandlers.update,
      { id, version: 1, changes: { lastActiveTenantId } },
      TestUsers.systemAdmin,
    );

  const switchAnswer = async (account: Account, tenantId: TenantId) =>
    answerOf(await switchTenant(await stack.jwt.sign(account), tenantId));

  test("is the last active one of the user", async () => {
    const { account, second } = await memberOfTwo();
    await setLastActive(account, second);
    expect(rolesIn((await signIn(account)).user)).toEqual({ tenantId: second, roles: ["Admin"] });
  });

  test("is the first one when the user left the last active one", async () => {
    const { account, first } = await memberOfTwo();
    await setLastActive(account, crypto.randomUUID());
    expect((await signIn(account)).user.tenantId).toBe(first);
  });

  test("is another one when the last active one is being destroyed", async () => {
    const { account, first, second } = await memberOfTwo();
    await setLastActive(account, first);
    await setStatus(first, "destroying");
    expect((await signIn(account)).user.tenantId).toBe(second);
  });

  test("is another one when the first one is disabled", async () => {
    const { account, first, second } = await memberOfTwo();
    await stack.http.writeOk(TenantHandlers.disable, { id: first }, TestUsers.systemAdmin);
    expect((await signIn(account)).user).toMatchObject({ id: account.id, tenantId: second });
  });

  test.each([
    ["destroying", "410 tenant_unavailable"],
    ["destroyFailed", "410 tenant_unavailable"],
    ["destroyed", "410 tenant_unavailable"],
    ["destroyRequested", "200"], // the destruction can still be cancelled
  ])("switched to while it is %s answers %s", async (status, answer) => {
    const { account, second } = await memberOfTwo();
    await setStatus(second, status);
    expect(await switchAnswer(account, second)).toBe(answer);
  });

  test("cannot be a foreign one, whose teardown a non-member does not learn", async () => {
    const account = await storedAccount(stack);
    const foreign = await storedTenant(stack);
    expect(await switchAnswer(account, foreign)).toBe("403 not_a_member");
    await setStatus(foreign, "destroying");
    expect(await switchAnswer(account, foreign)).toBe("403 not_a_member");
  });

  test("stays closed to a restricted member, at the switch and at the login", async () => {
    const { account, second } = await memberOfTwo();
    await updateUserViaEventStore(stack.db, account.id, { status: USER_STATUS.Restricted });
    expect(await switchAnswer(account, second)).toBe("403 principal_blocked");
    expect(await answerOf(await login(account.email))).toBe(`422 ${AuthErrors.accountRestricted}`);
  });

  test("stays closed to a deleted member whose status still says active", async () => {
    const { account, second } = await memberOfTwo();
    await softDeleteUserViaEventStore(stack.db, account.id);
    expect(await switchAnswer(account, second)).toBe("403 principal_blocked");
  });

  test("is open to a member without a stored user", async () => {
    const membership = { userId: crypto.randomUUID(), tenantId: await storedTenant(stack) };
    await seedTenantMembership(stack.db, { ...membership, roles: ["Member"] });
    const { userId, tenantId } = membership;
    const resolved = await stack.dispatcher.resolveActiveMembership(userId, tenantId);
    expect(resolved.kind).toBe("active");
  });
});
