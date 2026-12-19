// A tenant that is deleted leaves the sums of a sent message as they were: its recipient rows stay,
// but point at no person any more; those of every other tenant are untouched.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/feature.ts";
import { runTenantDestructionSweep } from "../../tenant-lifecycle/run-tenant-destroy.ts";
import { BroadcastQueries } from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import {
  firstTenantId,
  type Operator,
  secondTenantId,
  seedOperator,
} from "./broadcasts-harness.ts";
import {
  approvedBroadcast,
  detailOf,
  newMember,
  oneMinute,
  type SendStack,
  setupSendStack,
} from "./broadcasts-send-harness.ts";

const SET_PROFILE = "compliance-profiles:write:set-profile";

let send: SendStack;
let author: Operator;
let reviewer: Operator;

beforeAll(async () => {
  send = await setupSendStack({
    features: [createComplianceProfilesFeature(), createTenantLifecycleFeature()],
    tables: { tenantComplianceProfileTable },
  });
  author = await seedOperator(send.stack, "Anna Betrieb");
  reviewer = await seedOperator(send.stack, "Ben Betrieb");
});

afterAll(async () => {
  await send.stack.cleanup();
});

describe("tenant deletion", () => {
  test("the deletion pipeline detaches the recipients of the deleted tenant, keeps the sums and leaves the other tenant alone", async () => {
    const { stack } = send;
    const leaId = await newMember(send, firstTenantId);
    const maxId = await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await oneMinute(send);
    await oneMinute(send);
    const before = await detailOf(send, id, reviewer);
    expect(before.sums?.["sent"]).toBe(2);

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
    expect(await selectMany(stack.db, broadcastRecipientsTable, { userId: leaId })).toHaveLength(0);
    const detached = await selectMany<{ userId: string; state: string; result: string | null }>(
      stack.db,
      broadcastRecipientsTable,
      { broadcastId: id, tenantId: firstTenantId },
    );
    expect(detached).toHaveLength(1);
    expect(detached[0]?.result).toBe("sent");
    const untouched = await selectMany<{ userId: string; state: string; result: string | null }>(
      stack.db,
      broadcastRecipientsTable,
      { tenantId: secondTenantId },
    );
    expect(untouched).toHaveLength(1);
    expect(untouched[0]?.userId).toBe(maxId);
    expect(untouched[0]?.result).toBeNull();

    const after = await detailOf(send, id, reviewer);
    expect(after.sums).toEqual(before.sums);
    expect(after.resultText).toBe(before.resultText);

    // The destroyed tenant keeps its row; a recipient of a tenant without any row is the gone case.
    await updateMany(
      stack.db,
      broadcastRecipientsTable,
      { tenantId: crypto.randomUUID() },
      { broadcastId: id, tenantId: firstTenantId },
    );
    const listed = await stack.http.queryOk<{ rows: { tenantName: string }[] }>(
      BroadcastQueries.recipients,
      { id },
      reviewer,
    );
    expect(listed.rows.map((row) => row.tenantName)).toContain("Deleted workspace");
  });
});
