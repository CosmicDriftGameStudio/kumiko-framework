// With `tenantMayTightenRequiredPolicy` a tenant admin may raise the MFA requirement for the own
// tenant but never lower it below the app default / system value the tenant inherits.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { configureEntityFieldEncryption } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthErrors, AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { ConfigHandlers, createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createUserFeature } from "../../user/feature.ts";
import { UserHandlers } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { mfaRequiredConfigHandle } from "../config.ts";
import { createAuthMfaFeature } from "../feature.ts";
import { mfaStatusCheckerFromFeature } from "../feature-exports.ts";
import { userMfaEntity } from "../schema/user-mfa.ts";
import { AuthMfaHandlers } from "../web/constants.ts";

let stack: TestStack;

const TENANT_ID: TenantId = testTenantId(440);
const PASSWORD = "correct-horse-battery-2026"; // gitleaks:allow fake login password for the seeded test user
const EMPLOYEE_EMAIL = "employee-tighten@example.com";
const TENANT_ADMIN = createTestUser({ id: 441, tenantId: TENANT_ID, roles: ["TenantAdmin"] });
const SYSTEM_ADMIN = createTestUser({ id: 442, tenantId: TENANT_ID, roles: ["SystemAdmin"] });

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  configureEntityFieldEncryption(encryption);
  const authMfaFeature = createAuthMfaFeature({
    setupTokenSecret: "test-mfa-setup-token-secret-at-least-32-bytes!!",
    issuer: "Kumiko Test",
    challengeTokenSecret: "test-mfa-challenge-secret-at-least-32-bytes!!",
    requiredPolicy: "systemAdmins",
    tenantMayTightenRequiredPolicy: true,
  });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      authMfaFeature,
      createAuthEmailPasswordFeature({
        mfaStatusChecker: mfaStatusCheckerFromFeature(authMfaFeature),
      }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      mfaPreauthEnableStartHandler: AuthMfaHandlers.enableStartPreauth,
      mfaPreauthConfirmHandler: AuthMfaHandlers.enableConfirmPreauth,
      postAuthLanding: (args) => `/landing/${args.flow}/${args.roles.join(",")}`,
      loginErrorStatusMap: {
        [AuthErrors.invalidCredentials]: 401,
        [AuthErrors.noMembership]: 403,
      },
    },
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, userMfaEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    userTable,
    tenantMembershipsTable,
    configValuesTable,
    eventsTable,
  ]);
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    {
      email: EMPLOYEE_EMAIL,
      passwordHash: await hashPassword(PASSWORD),
      displayName: "Employee",
    },
    createTestUser({ id: 442, tenantId: TENANT_ID, roles: ["SystemAdmin"] }),
  );
  await seedTenantMembership(stack.db, {
    userId: created.id,
    tenantId: TENANT_ID,
    roles: ["User"],
  });
});

async function employeeLogin(): Promise<{ mfaSetupRequired?: boolean; token?: string }> {
  const res = await stack.http.raw("POST", "/api/auth/login", {
    email: EMPLOYEE_EMAIL,
    password: PASSWORD,
  });
  expect(res.status).toBe(200);
  return res.json();
}

describe("tenant tightens the MFA requirement", () => {
  test("admin sets all: an employee without a second factor must set one up", async () => {
    expect((await employeeLogin()).token).toBeDefined();

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "all" },
      TENANT_ADMIN,
    );

    const body = await employeeLogin();
    expect(body.mfaSetupRequired).toBe(true);
    expect(body.token).toBeUndefined();
  });

  test("admin tries optional under the system-wide admins requirement: rejected, policy stays", async () => {
    const err = await stack.http.writeErr(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "optional" },
      TENANT_ADMIN,
    );

    expect(err.httpStatus).toBe(400);
    expect(JSON.stringify(err.details)).toContain("auth-mfa.errors.policyOnlyTighten");
    expect((await employeeLogin()).token).toBeDefined();
  });

  test("a system value raised later applies to a tenant with its own weaker row", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "admins" },
      TENANT_ADMIN,
    );
    expect((await employeeLogin()).token).toBeDefined();

    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "all", scope: "system" },
      SYSTEM_ADMIN,
    );

    const body = await employeeLogin();
    expect(body.mfaSetupRequired).toBe(true);
    expect(body.token).toBeUndefined();
  });

  test("admin may keep the inherited level", async () => {
    await stack.http.writeOk(
      ConfigHandlers.set,
      { key: mfaRequiredConfigHandle.name, value: "systemAdmins" },
      TENANT_ADMIN,
    );
  });
});
