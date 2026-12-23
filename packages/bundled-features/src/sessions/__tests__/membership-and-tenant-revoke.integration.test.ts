import { beforeEach, describe, expect, test } from "bun:test";
import {
  defineFeature,
  EXT_ASSIGNABLE_ROLE,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { AuthErrors } from "../../auth-email-password/web/constants.ts";
import { collectAssignableAppRoles } from "../../tenant/index.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { TenantHandlers, TenantQueries } from "../../tenant/web/constants.ts";
import { UserHandlers } from "../../user/index.ts";
import { withMintedSession } from "../testing.ts";
import { type Member, OTHER_TENANT, PASSWORD, sessionsSuite, TENANT } from "./test-helpers.ts";

const APP_ROLE = "PropertyManager";
const appFeature = defineFeature("membership-revoke-app", (r) => {
  r.requires({ features: ["tenant"] });
  r.applyExtension({ name: EXT_ASSIGNABLE_ROLE, entity: APP_ROLE });
});

const { stack, signUp, signInAgain, writeAsOperator, whoAmI, liveSidsOf, ...app } = sessionsSuite({
  features: [appFeature],
  tenant: { assignableAppRoles: collectAssignableAppRoles([appFeature]) },
});

beforeEach(async () => {
  await seedTenant(stack.db, { id: TENANT, key: "tenant-a", name: "A" });
  await seedTenant(stack.db, { id: OTHER_TENANT, key: "tenant-b", name: "B" });
});

const joinOtherTenant = ({ userId }: Member) =>
  seedTenantMembership(stack.db, { userId, tenantId: OTHER_TENANT, roles: ["User"] });

/** A login goes to the tenant the user was last active in. `version` is that of the user row. */
async function signInTo(tenantId: TenantId, member: Member, version: number): Promise<Member> {
  const changes = { lastActiveTenantId: tenantId };
  await writeAsOperator(UserHandlers.update, { id: member.userId, changes, version });
  return signInAgain(member);
}

describe("update member roles", () => {
  async function signUpAdmin(): Promise<Member> {
    // A second one keeps the last-admin guard out of the way.
    await signUp(["TenantAdmin"]);
    return signUp(["TenantAdmin"]);
  }
  const setRoles = ({ token }: Member, { userId }: Member, roles: readonly string[]) =>
    app.writeOutcome(token, TenantHandlers.updateMemberRoles, { userId, roles });
  const listTeam = ({ token }: Member) => app.queryOutcome(token, TenantQueries.teamList);

  test("by the operator ends the member's session", async () => {
    const { userId, token } = await signUp();
    expect(await whoAmI(token)).toBe("200");
    await app.h.updateMemberRoles(userId, ["Admin"]);
    expect(await whoAmI(token)).toBe("401 revoked");
  });

  test("by an admin ends the member's session and keeps the admin's", async () => {
    const admin = await signUpAdmin();
    const member = await signUp();
    expect(await setRoles(admin, member, [APP_ROLE])).toBe("200");
    expect(await whoAmI(member.token)).toBe("401 revoked");
    expect(await listTeam(admin)).toBe("200");
  });

  test("on yourself keeps this session with the new roles and ends your others", async () => {
    const self = await signUpAdmin();
    const elsewhere = await signInAgain(self);
    expect(await listTeam(elsewhere)).toBe("200");

    expect(await setRoles(self, self, ["TenantAdmin", APP_ROLE])).toBe("200");

    const { rows } = await app.queryData<{ rows: { userId: string | null; roles: string[] }[] }>(
      self.token,
      TenantQueries.teamList,
    );
    const own = rows.find((row) => row.userId === self.userId);
    expect(own?.roles.toSorted()).toEqual([APP_ROLE, "TenantAdmin"]);
    expect(await listTeam(elsewhere)).toBe("401 revoked");
  });

  test("demoting yourself keeps the session and drops the admin access at once", async () => {
    const self = await signUpAdmin();
    expect(await listTeam(self)).toBe("200");
    expect(await setRoles(self, self, [APP_ROLE])).toBe("200");
    expect(await listTeam(self)).toBe("403 access_denied");
    expect(await whoAmI(self.token)).toBe("200");
  });
});

test("removing a member ends only the sessions in that tenant", async () => {
  const member = await signUp();
  await joinOtherTenant(member);
  const here = await signInTo(TENANT, member, 1);
  const there = await signInTo(OTHER_TENANT, member, 2);
  expect(await whoAmI(here.token)).toBe("200");
  expect(await whoAmI(there.token)).toBe("200");

  await writeAsOperator(TenantHandlers.removeMember, { userId: member.userId, tenantId: TENANT });

  expect(await whoAmI(here.token)).toBe("401 revoked");
  expect(await whoAmI(there.token)).toBe("200");
});

describe("disabling a tenant", () => {
  const disable = () => writeAsOperator(TenantHandlers.disable, { id: TENANT });

  test("ends and announces its members' sessions, not those in another tenant", async () => {
    const multi = await signUp();
    const members = [await signUp(), await signUp(), multi];
    await joinOtherTenant(multi);
    const there = await signInTo(OTHER_TENANT, multi, 1);
    for (const { token } of [...members, there]) expect(await whoAmI(token)).toBe("200");

    await disable();

    for (const { token } of members) expect(await whoAmI(token)).toBe("401 revoked");
    expect(await whoAmI(there.token)).toBe("200");
    const userIds = members.map(({ userId }) => userId);
    expect(await app.sessionsOf(...userIds)).toHaveLength(4);
    expect(await liveSidsOf(...userIds)).toEqual([there.sid]);
    expect((await app.sessionRow(there.sid)).tenantId).toBe(OTHER_TENANT);
    const announced = (await app.revocations()).filter(({ userId }) => userIds.includes(userId));
    expect(announced).toHaveLength(3);
    for (const { userId, sid } of members) {
      expect(announced).toContainEqual({ userId, sessionIds: [sid] });
    }
  });

  test("refuses a new login, which leaves no session", async () => {
    const { userId, email, token } = await signUp();
    await disable();
    const credentials = { email, password: PASSWORD };
    const refused = await stack.http.raw("POST", "/api/auth/login", credentials);
    expect(await outcomeOf(refused)).toBe(`422 ${AuthErrors.noMembership}`);
    expect(await app.sessionsOf(userId)).toHaveLength(1);
    expect(await whoAmI(token)).toBe("401 revoked");
  });

  test("again ends a session that slipped in during the first time", async () => {
    const { userId } = await signUp();
    await disable();
    const late = { id: userId, tenantId: TENANT, roles: ["User"] };
    const { sid } = await withMintedSession(app.sessionCreator, late);
    expect(await liveSidsOf(userId)).toEqual([String(sid)]);
    await disable();
    expect(await liveSidsOf(userId)).toEqual([]);
  });

  test("and enabling it keeps the old token dead while a new login works", async () => {
    const old = await signUp();
    await disable();
    await writeAsOperator(TenantHandlers.enable, { id: TENANT });
    expect(await whoAmI(old.token)).toBe("401 revoked");

    const fresh = await signInAgain(old);
    expect(await whoAmI(fresh.token)).toBe("200");
    expect(await app.sessionRow(fresh.sid)).toMatchObject({ tenantId: TENANT, revokedAt: null });
  });
});
