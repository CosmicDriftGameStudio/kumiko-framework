// The header query of the address history mask: state per address, tenant separation, no full address.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectSuccess, resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import { DeliveryHandlers, DeliveryQueries } from "../constants.ts";
import { type FeedbackHarness, NOTICE, setupFeedbackHarness } from "./address-feedback-harness.ts";

const tenantA = testTenantId(811);
const tenantB = testTenantId(812);
const ADDRESS = "history.person@example.com";
const provider = createSystemUser(SYSTEM_TENANT_ID);
const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });
const adminA = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantA });
const adminB = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantB });

type History = {
  id: string;
  title: string;
  subtitle?: string | null;
  state: "reachable" | "blocked";
};

let harness: FeedbackHarness;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  harness = await setupFeedbackHarness();
});
afterAll(async () => {
  resetBlindIndexKeyForTests();
  await harness.stack.cleanup();
});

describe("address history header", () => {
  const hashOfAddress = () => hashUnsubscribeAddress(ADDRESS) ?? "";

  test("an unknown address loads as reachable, not as a 404", async () => {
    const answer = await harness.stack.http.queryOk<History>(
      DeliveryQueries.addressHistory,
      { id: "unknown-hash" },
      adminA,
    );
    expect(answer).toMatchObject({ id: "unknown-hash", state: "reachable" });
  });

  test("a bounce blocks it, the answer never carries the full address, other tenants see nothing", async () => {
    const tenant = tenantA;
    await harness.service.notify(
      NOTICE,
      { route: { email: ADDRESS }, data: { title: "T", body: "B" } },
      createSystemUser(tenant),
      tenant,
    );
    await harness.runSendJobs(tenant);
    const [attempt] = await harness.attemptsOf(NOTICE, tenant);
    const feedback = await harness.stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: attempt?.id ?? "",
        outcome: "undeliverable",
        blocksAddress: true,
        providerEventId: "hist-1",
      },
      provider,
    );
    expectSuccess(feedback);

    const own = await harness.stack.http.queryOk<History>(
      DeliveryQueries.addressHistory,
      { id: hashOfAddress() },
      adminA,
    );
    expect(own.state).toBe("blocked");
    // A route without an account has no name: the shortened address is the title, with no second line.
    expect(own.title).toMatch(/^.\*{3}@/);
    expect(own.subtitle).toBeNull();
    expect(JSON.stringify(own)).not.toContain(ADDRESS);

    const foreign = await harness.stack.http.queryOk<History>(
      DeliveryQueries.addressHistory,
      { id: hashOfAddress() },
      adminB,
    );
    expect(foreign.state).toBe("reachable");
    expect(foreign.title).toBe("\u2013");

    const system = await harness.stack.http.queryOk<History>(
      DeliveryQueries.addressHistory,
      { id: hashOfAddress() },
      operator,
    );
    expect(system.state).toBe("blocked");
    expect(JSON.stringify(system)).not.toContain(ADDRESS);
  });
});
