// Drives the real tenant-lifecycle destruction sweep: a direct hook call with a hand-built
// TenantDb hides the escapeHatch grant the "app-data" stage actually resolves.

import { expect, test } from "bun:test";
import { isStreamArchived } from "@cosmicdrift/kumiko-framework/event-store";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { ComplianceProfileHandlers } from "../../compliance-profiles/index.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import { CHECKOUT_CONSENT_RECORDED_EVENT_QN } from "../events.ts";
import { CONSENT, consumerBillingSuite, TOPUP_PRICE } from "./billing-stage.ts";

const { stack, as } = consumerBillingSuite();

async function tenantWithProfile(profileKey = "eu-dsgvo") {
  const tenantId = await storedTenant(stack);
  const customer = as({ ...userOfNewTenant(), tenantId });
  await customer.write(ComplianceProfileHandlers.setProfile, { profileKey });
  return {
    ...customer,
    async payAndSubscribe() {
      await customer.send();
      await customer.sendPayment(await customer.ledgeredPayment());
    },
    async destroy() {
      await seedDestroyingTenant(stack, tenantId);
      expect(await driveDestructionToCompletion(stack, stack.db, tenantId)).toBe("destroyed");
    },
    streamsArchived: async () => ({
      subscription: await isStreamArchived(stack.db, tenantId, subscriptionAggregateId(tenantId)),
      payment: await isStreamArchived(stack.db, tenantId, paymentAggregateId(tenantId)),
    }),
  };
}

test("the tenant's rows go, its streams are archived, another tenant keeps all", async () => {
  const [destroyed, other] = [await tenantWithProfile(), await tenantWithProfile()];
  await destroyed.payAndSubscribe();
  await other.payAndSubscribe();

  await destroyed.destroy();

  expect(await destroyed.storedSubscriptions()).toEqual([]);
  expect(await destroyed.payments()).toEqual([]);
  expect(await destroyed.streamsArchived()).toEqual({ subscription: true, payment: true });
  expect(await other.storedSubscriptions()).toHaveLength(1);
  expect(await other.payments()).toHaveLength(1);
  expect(await other.streamsArchived()).toEqual({ subscription: false, payment: false });
});

test("the HGB profile keeps rows without provider ids and archives the streams", async () => {
  const customer = await tenantWithProfile("de-hr-dsgvo-hgb");
  await customer.payAndSubscribe();

  await customer.destroy();

  expect(await customer.storedSubscriptions()).toMatchObject([
    { providerCustomerId: "[erased]", providerSubscriptionId: "[erased]" },
  ]);
  expect(await customer.payments()).toMatchObject([{ providerCustomerId: "[erased]" }]);
  expect(await customer.streamsArchived()).toEqual({ subscription: true, payment: true });
});

test("a recorded checkout consent is archived with its stream and stays readable", async () => {
  const customer = await tenantWithProfile();
  await customer.checkout({ priceId: TOPUP_PRICE, mode: "payment", consent: CONSENT });
  const consentRecorded = [expect.objectContaining({ type: CHECKOUT_CONSENT_RECORDED_EVENT_QN })];
  expect(await customer.paymentEvents()).toEqual(consentRecorded);

  await customer.destroy();

  expect((await customer.streamsArchived()).payment).toBe(true);
  expect(await customer.paymentEvents()).toEqual([]);
  expect(await customer.paymentEvents({ includeArchived: true })).toEqual(consentRecorded);
});
