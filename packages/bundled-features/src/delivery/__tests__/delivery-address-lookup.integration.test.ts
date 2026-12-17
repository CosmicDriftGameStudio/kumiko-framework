// Support finds what happened to an address through its hash: the address is stored nowhere, the
// search leaves a trace event, and tenants never see each other's attempts.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import {
  DELIVERY_ADDRESS_LOOKED_UP_EVENT,
  DeliveryHandlers,
  DeliveryQueries,
} from "../constants.ts";
import { type FeedbackHarness, NOTICE, setupFeedbackHarness } from "./address-feedback-harness.ts";

const tenantA = testTenantId(811);
const tenantB = testTenantId(812);
const ADDRESS = "find.me@example.com";
const adminA = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantA });
const adminB = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantB });

let harness: FeedbackHarness;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 9).toString("base64"));
  harness = await setupFeedbackHarness();
  for (const tenant of [tenantA, tenantB]) {
    await harness.service.notify(
      NOTICE,
      { route: { email: ADDRESS }, data: { title: "T", body: "B" } },
      createSystemUser(tenant),
      tenant,
    );
  }
  await harness.service.notify(
    NOTICE,
    { route: { email: "other@example.com" }, data: { title: "T", body: "B" } },
    createSystemUser(tenantA),
    tenantA,
  );
});
afterAll(async () => {
  resetBlindIndexKeyForTests();
  await harness.stack.cleanup();
});

type LogRows = { rows: { tenantId: string; recipient: string | null }[] };

describe("look up an address", () => {
  test("the hash finds the attempts of that address in the own tenant only", async () => {
    const { addressHash } = await harness.stack.http.writeOk<{ addressHash: string }>(
      DeliveryHandlers.lookUpAddress,
      { address: ADDRESS, reason: "Customer asks where the mail is" },
      adminA,
    );
    expect(addressHash).toBe(hashUnsubscribeAddress(ADDRESS) ?? "");

    const found = await harness.stack.http.queryOk<LogRows>(
      DeliveryQueries.log,
      { addressHash },
      adminA,
    );
    expect(found.rows).toHaveLength(1);
    expect(found.rows[0]?.tenantId).toBe(tenantA);

    // The other tenant's admin gets the same hash but only sees their own attempt.
    const foreign = await harness.stack.http.queryOk<LogRows>(
      DeliveryQueries.log,
      { addressHash },
      adminB,
    );
    expect(foreign.rows.map((r) => r.tenantId)).toEqual([tenantB]);
  });

  test("the search leaves a trace with the reason and no address", async () => {
    const events = await selectMany<{ payload: Record<string, unknown> }>(
      harness.stack.db,
      eventsTable,
      { type: DELIVERY_ADDRESS_LOOKED_UP_EVENT },
    );
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(JSON.stringify(event.payload)).not.toContain(ADDRESS);
      expect(event.payload["reason"]).toBe("Customer asks where the mail is");
    }
  });

  test("filters combine: channel and recipient narrow the result, a mismatch finds nothing", async () => {
    const hash = hashUnsubscribeAddress(ADDRESS) ?? "";
    const email = await harness.stack.http.queryOk<LogRows>(
      DeliveryQueries.log,
      { addressHash: hash, channel: "email", from: "2000-01-01T00:00:00Z" },
      adminA,
    );
    expect(email.rows).toHaveLength(1);
    const other = await harness.stack.http.queryOk<LogRows>(
      DeliveryQueries.log,
      { addressHash: hash, channel: "push" },
      adminA,
    );
    expect(other.rows).toEqual([]);
    const future = await harness.stack.http.queryOk<LogRows>(
      DeliveryQueries.log,
      { addressHash: hash, from: "2999-01-01T00:00:00Z" },
      adminA,
    );
    expect(future.rows).toEqual([]);
  });

  test("a reason that is too short is refused", async () => {
    const res = await harness.stack.http.write(
      DeliveryHandlers.lookUpAddress,
      { address: ADDRESS, reason: "x" },
      adminA,
    );
    expect(res.status).toBe(400);
  });

  test("a plain user may not search", async () => {
    const res = await harness.stack.http.write(
      DeliveryHandlers.lookUpAddress,
      { address: ADDRESS, reason: "just curious" },
      createTestUser({ roles: ["User"], tenantId: tenantA }),
    );
    expect(res.status).toBe(403);
  });
});
