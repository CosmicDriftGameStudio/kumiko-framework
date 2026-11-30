// Login runs in a handler transaction and must read through it. With a pool of 2,
// three parallel logins hang if each holds a connection and waits for a second one.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { defineFeature, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { hashPassword } from "../../shared/index.ts";
import { createTenantFeature, TenantHandlers, tenantMembershipsTable } from "../../tenant/index.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenantMembership } from "../../tenant/testing.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature, UserHandlers, userEntity } from "../../user/index.ts";
import { createAuthEmailPasswordFeature } from "../feature.ts";
import { AuthHandlers } from "../web/constants.ts";

const POOL_SIZE = 2;
const PARALLEL_LOGINS = POOL_SIZE + 1;

const TENANT: TenantId = testTenantId(1);
const EMAIL = "pool@example.com";
const PASSWORD = "correct-horse-battery-staple";

// Reads through ctx.db, so the claims run on the login transaction under the saturated pool.
const membershipCountFeature = defineFeature("memberships", (r) => {
  r.authClaims(async (_user, ctx) => {
    const rows = await ctx.db.selectMany(tenantMembershipsTable);
    return { count: rows.length };
  });
});

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  const resolver = createConfigResolver({ cipher: encryption });

  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createAuthEmailPasswordFeature(),
      membershipCountFeature,
    ],
    extraContext: { configResolver: resolver, configEncryption: encryption },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
    },
    dbPoolMax: POOL_SIZE,
  });

  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable });

  await stack.http.writeOk(
    TenantHandlers.create,
    { id: TENANT, key: `t-${TENANT.slice(-8)}`, name: "Tenant" },
    TestUsers.systemAdmin,
  );
  const created = await stack.http.writeOk<{ id: string }>(
    UserHandlers.create,
    { email: EMAIL, passwordHash: await hashPassword(PASSWORD), displayName: "pool" },
    TestUsers.systemAdmin,
  );
  await seedTenantMembership(stack.db, { userId: created.id, tenantId: TENANT, roles: ["Member"] });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("parallel logins on a saturated pool", () => {
  test("every login answers with a token", async () => {
    expect(stack.dbPoolMax).toBe(POOL_SIZE);

    const responses = await Promise.all(
      Array.from({ length: PARALLEL_LOGINS }, () =>
        stack.http.raw("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD }),
      ),
    );

    for (const res of responses) {
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.token).toBeTypeOf("string");
      const payload = await stack.jwt.verify(body.token);
      expect(payload.claims).toEqual({ "memberships:count": 1 });
    }
  });
});
