import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, emptyStackBeforeEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { ConfigHandlers } from "../../config/index.ts";
import { type AuthAnswer, mfaStackForSuite, requiredPolicy } from "./mfa-stage.ts";

type SignIn = { login: (user: Account) => Promise<AuthAnswer> };

async function expectSetupRequired({ login }: SignIn, user: Account) {
  const answer = await login(user);
  expect(answer).toMatchObject({ status: 200, mfaSetupRequired: true });
  expect(answer).not.toHaveProperty("token");
}

async function expectSignedIn({ login }: SignIn, user: Account) {
  const answer = await login(user);
  expect(answer.status).toBe(200);
  expect(answer).not.toHaveProperty("mfaSetupRequired");
  expect(answer.token).toBeTypeOf("string");
}

describe('app default "all"', () => {
  const stage = mfaStackForSuite({ mfa: { requiredPolicy: "all" } });

  test("applies without any config row", async () => {
    await expectSetupRequired(stage, await stage.seedMember());
  });

  test.each(["TenantAdmin", "Admin", "SystemAdmin"])(
    "a %s may not write the policy, and it stays",
    async (role) => {
      const member = await stage.seedMember();
      const refusal = await stage.stack.http.writeErr(
        ConfigHandlers.set,
        requiredPolicy("optional"),
        colleagueOf(member, [role]),
      );
      expect(refusal.httpStatus).toBe(403);
      await expectSetupRequired(stage, member);
    },
  );

  test("a system write overrides it for that tenant", async () => {
    const member = await stage.seedMember();
    await stage.setPolicyAsSystem(member, "optional");
    await expectSignedIn(stage, member);
  });
});

describe('app default "systemAdmins"', () => {
  const stage = mfaStackForSuite({ mfa: { requiredPolicy: "systemAdmins" } });

  test("an unenrolled SystemAdmin gets the setup step, no session", async () => {
    await expectSetupRequired(stage, await stage.seedMember({ globalRoles: ["SystemAdmin"] }));
  });

  test("an unenrolled TenantAdmin logs in normally", async () => {
    await expectSignedIn(stage, await stage.seedMember({ roles: ["TenantAdmin"] }));
  });
});

describe('a tenant may tighten "systemAdmins"', () => {
  const stage = mfaStackForSuite({
    mfa: { requiredPolicy: "systemAdmins", tenantMayTightenRequiredPolicy: true },
  });
  const { stack } = stage;
  // One test raises the system value, which counts for every tenant.
  emptyStackBeforeEachTest(stack);

  const adminOf = (member: SessionUser) => colleagueOf(member, ["TenantAdmin"]);

  test('"all": a member without a second factor must set one up', async () => {
    const member = await stage.seedMember();
    await expectSignedIn(stage, member);
    await stack.http.writeOk(ConfigHandlers.set, requiredPolicy("all"), adminOf(member));
    await expectSetupRequired(stage, member);
  });

  test('"optional" would loosen it: rejected, the policy stays', async () => {
    const member = await stage.seedMember();
    const refusal = await stack.http.writeErr(
      ConfigHandlers.set,
      requiredPolicy("optional"),
      adminOf(member),
    );
    expect(refusal.httpStatus).toBe(400);
    expect(JSON.stringify(refusal.details)).toContain("auth-mfa.errors.policyOnlyTighten");
    await expectSignedIn(stage, member);
  });

  test("a system value raised later applies to a tenant with its own weaker row", async () => {
    const member = await stage.seedMember();
    await stack.http.writeOk(ConfigHandlers.set, requiredPolicy("admins"), adminOf(member));
    await expectSignedIn(stage, member);

    const systemWide = { ...requiredPolicy("all"), scope: "system" };
    await stack.http.writeOk(ConfigHandlers.set, systemWide, TestUsers.systemAdmin);
    await expectSetupRequired(stage, member);
  });

  test("keeping the inherited level is accepted", async () => {
    const admin = adminOf(await stage.seedMember());
    await stack.http.writeOk(ConfigHandlers.set, requiredPolicy("systemAdmins"), admin);
  });
});
