import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { deliveryWithdrawalsTable } from "../../delivery/tables.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { BroadcastReach, BroadcastScope } from "../constants.ts";
import { createBroadcastsFeature } from "../feature.ts";
import { broadcastRecipientsTable, broadcastsTable } from "../tables.ts";

export const firstTenantId = testTenantId(8101);
export const secondTenantId = testTenantId(8102);

export type Operator = ReturnType<typeof createTestUser>;

export async function setupBroadcastStack(): Promise<TestStack> {
  const stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createBroadcastsFeature(),
    ],
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    deliveryWithdrawalsTable,
    inAppMessagesTable,
    broadcastsTable,
    broadcastRecipientsTable,
  });
  await seedTenant(stack.db, {
    id: firstTenantId,
    key: `t-${firstTenantId}`,
    name: "Hausverwaltung Berger",
  });
  await seedTenant(stack.db, {
    id: secondTenantId,
    key: `t-${secondTenantId}`,
    name: "Verwaltung Nord",
  });
  return stack;
}

let counter = 0;

export async function seedPerson(
  stack: TestStack,
  displayName: string,
  options: { tenantId?: string; roles?: readonly string[]; memberRoles?: string[] } = {},
): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `broadcast-${counter}@example.com`,
    displayName,
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
    ...(options.roles ? { roles: options.roles } : {}),
  });
  if (options.tenantId !== undefined) {
    await seedTenantMembership(stack.db, {
      userId: id,
      tenantId: options.tenantId,
      roles: options.memberRoles ?? ["TenantMember"],
    });
  }
  return id;
}

export async function seedOperator(stack: TestStack, displayName: string): Promise<Operator> {
  const id = await seedPerson(stack, displayName, { roles: ["SystemAdmin"] });
  return createTestUser({ id, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] });
}

export const sampleContent = {
  subject: "Wartung am Samstag",
  text: "Am Samstag ist der Dienst von 6 bis 7 Uhr nicht erreichbar.",
  scope: BroadcastScope.all,
  reach: BroadcastReach.allMembers,
} as const;
