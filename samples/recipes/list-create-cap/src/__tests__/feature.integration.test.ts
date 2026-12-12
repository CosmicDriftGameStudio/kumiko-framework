import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createBillingFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/billing-foundation";
import { createCapOverviewFeature } from "@cosmicdrift/kumiko-bundled-features/cap-overview";
import { CapOverviewQueries } from "@cosmicdrift/kumiko-bundled-features/cap-overview/constants";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import {
  configValuesTable,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenant } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import {
  createTierEngineFeature,
  TierEngineHandlers,
} from "@cosmicdrift/kumiko-bundled-features/tier-engine";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { TASK_CAP_ID, TASK_LIMIT, taskCap, taskListFeature } from "../feature";

type UsageRow = { id: string; used: number | null; limit: number | null };

let stack: TestStack;
const TENANT = testTenantId(1);
const admin = createTestUser({ id: 1, roles: ["Admin", "TenantAdmin"], tenantId: TENANT });

beforeAll(async () => {
  const cipher = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createTierEngineFeature({ defaultTier: "free" }),
      createBillingFoundationFeature(),
      createCapOverviewFeature({ caps: [taskCap] }),
      taskListFeature,
    ],
    extraContext: { configResolver: createConfigResolver({ cipher }), configEncryption: cipher },
  });
  await unsafePushTables(stack.db, { configValuesTable });
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  await seedTenant(stack.db, { id: TENANT, key: "list-create-cap", name: "List create cap" });
  const owner = createTestUser({ id: 2, tenantId: TENANT, roles: ["TenantAdmin", "SystemAdmin"] });
  await stack.http.writeOk(TierEngineHandlers.create, { tier: "free" }, owner);
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

async function usageOfTasks(): Promise<UsageRow | undefined> {
  const { rows } = await stack.http.queryOk<{ rows: UsageRow[] }>(
    CapOverviewQueries.capsUsage,
    {},
    admin,
  );
  return rows.find((row) => row.id === TASK_CAP_ID);
}

// The list's createCap reads exactly this row: `id` is the cap, `used >= limit` locks Create.
describe("list createCap: caps:usage", () => {
  test("usage follows the rows and reaches the limit", async () => {
    expect(await usageOfTasks()).toMatchObject({ used: 0, limit: TASK_LIMIT });

    for (const title of ["one", "two"]) {
      await stack.http.writeOk("list-create-cap:write:task:create", { title }, admin);
    }

    expect(await usageOfTasks()).toMatchObject({ used: TASK_LIMIT, limit: TASK_LIMIT });
  });
});
