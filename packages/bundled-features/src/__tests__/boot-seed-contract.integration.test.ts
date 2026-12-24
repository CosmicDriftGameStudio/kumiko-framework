// Pins the shared boot-seed contract (DEFAULT_SEED_IF_EXISTS="skip") across
// event-sourced seed helpers. Feature-specific behaviour stays in each
// helper's own test file; here we assert cross-cutting invariants only.

import { describe, expect, test } from "bun:test";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { createComplianceProfilesFeature } from "../compliance-profiles/feature.ts";
import { tenantComplianceProfileTable } from "../compliance-profiles/schema/profile-selection.ts";
import { seedComplianceProfile } from "../compliance-profiles/seeding.ts";
import { createTemplateResolverFeature } from "../template-resolver/feature.ts";
import { seedTextBlock } from "../template-resolver/seeding.ts";
import { type TemplateResourceRow, templateResourcesTable } from "../template-resolver/table.ts";

const stack = setupTestStackForSuite(() => ({
  features: [createTemplateResolverFeature(), createComplianceProfilesFeature()],
}));

describe("boot-seed contract: a second boot keeps what an update changed", () => {
  test("seedTextBlock", async () => {
    const block = { tenantId: testTenantId(301), slug: "imprint", locale: "de" };
    const seeded = { ...block, title: "Impressum", content: "seed body" };
    const edited = { ...block, title: "Impressum (edited)", content: "admin body" };

    await seedTextBlock(stack.db, seeded);
    await seedTextBlock(stack.db, { ...edited, ifExists: "update" });
    await seedTextBlock(stack.db, seeded);

    const row = await fetchOne<TemplateResourceRow>(stack.db, templateResourcesTable, block);
    expect(row).toMatchObject({ ...edited, version: 2 });
    expect(await storedEvents(stack.db, { aggregateId: String(row?.id) })).toHaveLength(2);
  });

  test("seedComplianceProfile", async () => {
    const tenantId = testTenantId(302);

    await seedComplianceProfile(stack.db, { tenantId, profileKey: "eu-dsgvo" });
    await seedComplianceProfile(stack.db, {
      tenantId,
      profileKey: "swiss-dsg",
      ifExists: "update",
    });
    await seedComplianceProfile(stack.db, { tenantId, profileKey: "eu-dsgvo" });

    const row = await fetchOne<{ id: string }>(stack.db, tenantComplianceProfileTable, {
      tenantId,
    });
    expect(row).toMatchObject({ profileKey: "swiss-dsg", version: 2 });
    const events = await storedEvents(stack.db, { aggregateId: String(row?.id) });
    expect(events.map(({ type }) => type)).toEqual([
      "tenant-compliance-profile.created",
      "tenant-compliance-profile.updated",
    ]);
  });
});
