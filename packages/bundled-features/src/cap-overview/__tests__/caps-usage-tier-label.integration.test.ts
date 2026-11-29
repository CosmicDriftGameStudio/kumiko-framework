import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createBillingFoundationFeature } from "../../billing-foundation/index.ts";
import {
  createComplianceProfilesFeature,
  tenantComplianceProfileEntity,
} from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import {
  createTierEngineFeature,
  TierEngineHandlers,
  tierAssignmentEntity,
} from "../../tier-engine/index.ts";
import { createCapOverviewFeature } from "../feature.ts";
import type { CapSpec } from "../types.ts";
import { CapOverviewQueries } from "../web/constants.ts";

const TENANT_A = testTenantId(9301);

const labelledCap: CapSpec = {
  id: "labelled",
  label: "test.cap.labelled",
  limit: () => 10,
  usage: () => Promise.resolve(1),
  subLabel: "test.cap.plan",
  tierLabels: { pro: "Professional" },
};

const unlabelledCap: CapSpec = {
  id: "unlabelled",
  label: "test.cap.unlabelled",
  limit: () => 10,
  usage: () => Promise.resolve(1),
  subLabel: "test.cap.plan",
  tierLabels: { other: "Other" },
};

type UsageResult = {
  rows: readonly { id: string; subLabelParams?: Readonly<Record<string, string>> }[];
};

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createBillingFoundationFeature(),
      createTierEngineFeature(),
      createCapOverviewFeature({ caps: [labelledCap, unlabelledCap] }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  await unsafeCreateEntityTable(stack.db, tenantComplianceProfileEntity);
  configurePiiSubjectKms(new InMemoryKmsAdapter());

  await seedTenant(stack.db, { id: TENANT_A, key: "cap-overview-tier-label", name: "Tenant A" });
  const owner = createTestUser({
    id: 93011,
    tenantId: TENANT_A,
    roles: ["TenantAdmin", "SystemAdmin"],
  });
  await stack.http.writeOk(TierEngineHandlers.create, { tier: "pro" }, owner);
});

afterAll(async () => {
  await stack.cleanup();
  resetPiiSubjectKmsForTests();
});

describe("caps:usage subLabelParams tier name", () => {
  test("a tier with a tierLabels entry passes its display name as tierLabel, tier stays the code", async () => {
    const admin = createTestUser({ id: 93012, tenantId: TENANT_A, roles: ["TenantAdmin"] });
    const result = await stack.http.queryOk<UsageResult>(CapOverviewQueries.capsUsage, {}, admin);
    expect(result.rows.find((r) => r.id === "labelled")?.subLabelParams).toEqual({
      tier: "pro",
      tierLabel: "Professional",
    });
  });

  test("a tier without a tierLabels entry falls back to the code", async () => {
    const admin = createTestUser({ id: 93012, tenantId: TENANT_A, roles: ["TenantAdmin"] });
    const result = await stack.http.queryOk<UsageResult>(CapOverviewQueries.capsUsage, {}, admin);
    expect(result.rows.find((r) => r.id === "unlabelled")?.subLabelParams).toEqual({
      tier: "pro",
      tierLabel: "pro",
    });
  });
});
