// The sender test button says "sent" only when a mail really went out or waits to go out: a blocked
// address, an opt-out or a missing mail channel must not end in a success message.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { expectSuccess, resetBlindIndexKeyForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { DeliveryHandlers } from "../constants.ts";
import {
  type FeedbackHarness,
  mailRender,
  NOTICE,
  notifyMember,
  sentMails,
  setupFeedbackHarness,
} from "./address-feedback-harness.ts";

const openTenant = testTenantId(821);
const blockedTenant = testTenantId(822);
const provider = createSystemUser(SYSTEM_TENANT_ID);

let harness: FeedbackHarness;

beforeAll(async () => {
  configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
  harness = await setupFeedbackHarness();
});
afterAll(async () => {
  resetBlindIndexKeyForTests();
  await harness.stack.cleanup();
});

afterEach(() => {
  mailRender.fails = false;
});

describe("sender test mail", () => {
  test("an app that cannot render mails answers that nothing went out", async () => {
    const adminId = await harness.newMember(openTenant, "no-template@example.com");
    const admin = createTestUser({ id: adminId, roles: ["TenantAdmin"], tenantId: openTenant });
    const sentBefore = sentMails.length;
    mailRender.fails = true;

    const refused = await harness.stack.http.writeErr(DeliveryHandlers.sendSenderTest, {}, admin);

    expect(refused.i18nKey).toBe("delivery.errors.senderTestFailed");
    expect(sentMails).toHaveLength(sentBefore);
  });

  test("an address that can receive mail ends in a success", async () => {
    const adminId = await harness.newMember(openTenant, "open-own@example.com");
    const admin = createTestUser({ id: adminId, roles: ["TenantAdmin"], tenantId: openTenant });

    const result = await harness.stack.http.writeOk<{ kind: string }>(
      DeliveryHandlers.sendSenderTest,
      {},
      admin,
    );

    expect(result.kind).toBe("sent");
  });

  test("an own address that bounced before is no success: nothing went out", async () => {
    const adminId = await harness.newMember(blockedTenant, "blocked-own@example.com");
    const admin = createTestUser({ id: adminId, roles: ["TenantAdmin"], tenantId: blockedTenant });
    await notifyMember(harness, blockedTenant, NOTICE, adminId);
    await harness.runSendJobs(blockedTenant);
    const [first] = await harness.attemptsOf(NOTICE, blockedTenant);
    const reported = await harness.stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: first?.id ?? "",
        outcome: "undeliverable",
        blocksAddress: true,
        providerEventId: "sender-test-bounce",
      },
      provider,
    );
    expectSuccess(reported);

    const refused = await harness.stack.http.writeErr(DeliveryHandlers.sendSenderTest, {}, admin);

    expect(refused.i18nKey).toBe("delivery.errors.senderTestFailed");
  });
});
