// A default can be stored per role next to the default for everybody. Storage only: every reader
// sees the rows without a role, and a table rebuilt from events written before roles existed
// ends up with the empty role.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { generateDeterministicId } from "@cosmicdrift/kumiko-framework/utils";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { selectPoliciesForMembers } from "../db/queries/policies.ts";
import { createDeliveryFeature } from "../feature.ts";
import { notificationPoliciesTable } from "../tables.ts";
import { upsertPolicy } from "../upsert-policy.ts";

const actor = TestUsers.admin;
const tenantId = actor.tenantId;
let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), createDeliveryFeature()],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable, notificationPoliciesTable]);
});

function tenantDb() {
  return createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
}

const base = { tenantId, category: "updates", channel: "email", locked: true, setByUserId: null };

describe("notification policy per role", () => {
  test("a role gets its own row, the default for everybody keeps its id and stays the only one read", async () => {
    await upsertPolicy(tenantDb(), actor, { ...base, mode: "when-unread" });
    await upsertPolicy(tenantDb(), actor, { ...base, mode: "immediate", role: "Manager" });

    const rows = await selectMany<{ id: string; role: string; mode: string }>(
      stack.db,
      notificationPoliciesTable,
      { tenantId },
    );
    expect(rows).toHaveLength(2);
    const everybody = rows.find((row) => row.role === "");
    expect(everybody?.id).toBe(
      generateDeterministicId("delivery:notification-policy", `${tenantId}|updates|email`),
    );
    expect(rows.find((row) => row.role === "Manager")?.id).not.toBe(everybody?.id);

    const read = (await selectPoliciesForMembers(tenantDb(), tenantId, ["nobody"])).get("nobody");
    expect(JSON.stringify(read)).toContain("when-unread");
    expect(JSON.stringify(read)).not.toContain('"immediate"');
  });

  test("a rebuild from events written before roles existed gives the empty role", async () => {
    await upsertPolicy(tenantDb(), actor, { ...base, mode: "when-unread" });
    const [event] = await selectMany<{
      aggregateId: string;
      aggregateType: string;
      type: string;
      payload: Record<string, unknown>;
    }>(stack.db, eventsTable, { tenantId });
    if (!event) throw new Error("expected the policy create event");

    await resetTestTables(stack.db, [eventsTable, notificationPoliciesTable]);
    const { role: _role, ...oldPayload } = event.payload;
    await append(stack.db, {
      aggregateId: event.aggregateId,
      aggregateType: event.aggregateType,
      tenantId,
      expectedVersion: 0,
      type: event.type,
      payload: oldPayload,
      metadata: { userId: "system" },
    });

    await rebuildProjection("delivery:projection:notification-policy-entity", {
      db: stack.db,
      registry: stack.registry,
    });

    const rows = await selectMany<{ role: string; mode: string }>(
      stack.db,
      notificationPoliciesTable,
      { tenantId },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("");
    expect(rows[0]?.mode).toBe("when-unread");
  });
});
