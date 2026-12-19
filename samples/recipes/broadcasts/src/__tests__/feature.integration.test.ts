// The documented flow with two operators: write, submit, the author is refused, the second operator
// approves, stop. The code is the one embedded on the docs page (usage.ts, broadcastFlow).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  BroadcastErrors,
  BroadcastState,
  broadcastRecipientsTable,
  broadcastsTable,
  createBroadcastsFeature,
} from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  configValuesTable,
  createConfigFeature,
} from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  deliveryWithdrawalsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import {
  createTenantFeature,
  tenantMembershipsTable,
} from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  setupTestStack,
  type TestStack,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { type BroadcastClient, broadcastFlow } from "../usage";

const TENANT = testTenantId(9101);

let stack: TestStack;

type Operator = ReturnType<typeof createTestUser>;

async function seedOperator(name: string): Promise<Operator> {
  const { id } = await seedUser(stack.db, {
    email: `${name}@example.com`,
    displayName: name,
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
    roles: ["SystemAdmin"],
  });
  return createTestUser({ id, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] });
}

// Adapt the test stack to the host-facing client the docs embed uses.
const clientOf = (as: Operator): BroadcastClient => ({
  write: <T>(type: string, payload: unknown) => stack.http.writeOk<T>(type, payload, as),
  query: <T>(type: string, payload: unknown) => stack.http.queryOk<T>(type, payload, as),
  refused: async (type, payload) => {
    const refusal = await stack.http.writeErr(type, payload, as);
    return refusal.i18nKey ?? "";
  },
});

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createBroadcastsFeature(),
    ],
  });
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    deliveryWithdrawalsTable,
    inAppMessagesTable,
    broadcastsTable,
    broadcastRecipientsTable,
  });
  await seedTenant(stack.db, { id: TENANT, key: `t-${TENANT}`, name: "Hausverwaltung Berger" });
  const member = await seedUser(stack.db, {
    email: "member@example.com",
    displayName: "Lena Member",
    passwordHash: "x",
    emailVerified: true,
    locale: "de",
  });
  await seedTenantMembership(stack.db, {
    userId: member.id,
    tenantId: TENANT,
    roles: ["TenantMember"],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("broadcast message flow", () => {
  test("the author is refused, the second operator approves, stop ends it", async () => {
    const author = clientOf(await seedOperator("author"));
    const approver = clientOf(await seedOperator("approver"));

    const result = await broadcastFlow(author, approver);

    expect(result.authorRefusal).toBe(`broadcasts.errors.${BroadcastErrors.sameAuthor}`);
    expect(result.recipientCount).toBe(1);
    expect(result.approvedState).toBe(BroadcastState.approved);
    expect(result.stoppedState).toBe(BroadcastState.stopped);
  });
});
