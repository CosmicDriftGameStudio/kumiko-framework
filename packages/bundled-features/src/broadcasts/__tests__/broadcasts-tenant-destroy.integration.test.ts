// A tenant that is deleted takes its recipient rows with it, those of every other tenant stay.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliveryWithdrawalsTable, notificationPoliciesTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/feature.ts";
import { runTenantDestructionSweep } from "../../tenant-lifecycle/run-tenant-destroy.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { BroadcastHandlers, BroadcastQueries } from "../constants.ts";
import { createBroadcastsFeature } from "../feature.ts";
import { broadcastRecipientsTable, broadcastsTable } from "../tables.ts";
import {
  firstTenantId,
  type Operator,
  sampleContent,
  secondTenantId,
  seedOperator,
  seedPerson,
} from "./broadcasts-harness.ts";

const SET_PROFILE = "compliance-profiles:write:set-profile";

let stack: TestStack;
let author: Operator;
let reviewer: Operator;

type Detail = { id: string; version: number; countNow: number };

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createBroadcastsFeature(),
      createTenantLifecycleFeature(),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    tenantComplianceProfileTable,
    deliveryWithdrawalsTable,
    notificationPoliciesTable,
    inAppMessagesTable,
    broadcastsTable,
    broadcastRecipientsTable,
  });
  for (const [id, name] of [
    [firstTenantId, "Hausverwaltung Berger"],
    [secondTenantId, "Verwaltung Nord"],
  ] as const) {
    await stack.http.writeOk(
      "tenant:write:create",
      { id, key: `t-${id}`, name },
      TestUsers.systemAdmin,
    );
  }
  author = await seedOperator(stack, "Anna Betrieb");
  reviewer = await seedOperator(stack, "Ben Betrieb");
  await seedPerson(stack, "Lea", { tenantId: firstTenantId });
  await seedPerson(stack, "Max", { tenantId: secondTenantId });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("tenant deletion", () => {
  test("the deletion pipeline removes the recipients of the deleted tenant and keeps the other", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      BroadcastHandlers.create,
      sampleContent,
      author,
    );
    const draft = await stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, author);
    await stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, author);
    const review = await stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, reviewer);
    await stack.http.writeOk(
      BroadcastHandlers.approve,
      { id, version: review.version, expectedCount: review.countNow },
      reviewer,
    );
    expect(
      await selectMany(stack.db, broadcastRecipientsTable, { tenantId: firstTenantId }),
    ).toHaveLength(1);
    expect(
      await selectMany(stack.db, broadcastRecipientsTable, { tenantId: secondTenantId }),
    ).toHaveLength(1);

    await stack.http.writeOk(
      SET_PROFILE,
      { profileKey: "eu-dsgvo" },
      createTestUser({ id: TestUsers.admin.id, tenantId: firstTenantId, roles: ["TenantAdmin"] }),
    );
    await updateTenantViaEventStore(stack.db, firstTenantId, { status: "destroying" });

    const farFuture = getTemporal()
      .Now.instant()
      .add({ hours: 24 * 3650 });
    let status = "";
    for (let i = 0; i < 20; i++) {
      await runTenantDestructionSweep({ db: stack.db, registry: stack.registry, now: farFuture });
      const rows = await selectMany(stack.db, tenantTable, { id: firstTenantId });
      status = String(rows[0]?.["status"]);
      if (status === "destroyed" || status === "destroyFailed") break;
    }

    expect(status).toBe("destroyed");
    expect(
      await selectMany(stack.db, broadcastRecipientsTable, { tenantId: firstTenantId }),
    ).toHaveLength(0);
    expect(
      await selectMany(stack.db, broadcastRecipientsTable, { tenantId: secondTenantId }),
    ).toHaveLength(1);
  });
});
