import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  CHECKOUT_CONSENT_RECORDED_EVENT_SHORT,
  CONTRACT_CONFIRMATION_ISSUED_EVENT_SHORT,
  checkoutConsentRecordedPayloadSchema,
  contractConfirmationIssuedPayloadSchema,
  INVOICE_PAID_EVENT_QN,
  PAYMENT_RECEIVED_EVENT_QN,
  SUBSCRIPTION_CREATED_EVENT_QN,
  SUBSCRIPTION_UPDATED_EVENT_QN,
} from "../events.ts";
import { createRecordChargeConsentHandler } from "../handlers/record-charge-consent.write.ts";
import type { ConsumerProtectionOptions, ResolvedBillingFoundationOptions } from "../types.ts";
import { SubscriptionFoundationHandlers, SubscriptionStatuses } from "../web/constants.ts";
import { createIssueContractConfirmationHandler } from "./issue-confirmation.ts";
import { registerConsumerProtectionMails } from "./mail-notifications.ts";
import { registerContractTermination } from "./register-termination.ts";

type ConfirmationTrigger = {
  readonly eventQn: string;
  readonly jobName: string;
  readonly stream: "subscription" | "payment";
};

const CONFIRMATION_TRIGGERS: readonly ConfirmationTrigger[] = [
  {
    eventQn: SUBSCRIPTION_CREATED_EVENT_QN,
    jobName: "confirm-on-subscription-created",
    stream: "subscription",
  },
  {
    eventQn: SUBSCRIPTION_UPDATED_EVENT_QN,
    jobName: "confirm-on-subscription-updated",
    stream: "subscription",
  },
  { eventQn: INVOICE_PAID_EVENT_QN, jobName: "confirm-on-invoice-paid", stream: "subscription" },
  { eventQn: PAYMENT_RECEIVED_EVENT_QN, jobName: "confirm-on-payment-received", stream: "payment" },
];

function isConfirmableSubscriptionStatus(status: unknown): boolean {
  return status === SubscriptionStatuses.active || status === SubscriptionStatuses.trialing;
}

export function registerConsumerProtection(
  r: FeatureRegistrar,
  options: ResolvedBillingFoundationOptions,
  consumerProtection: ConsumerProtectionOptions,
): void {
  r.requires({ features: ["template-resolver", "delivery", "user", "tenant"] });
  registerConsumerProtectionMails(r, consumerProtection.addressForm);
  registerContractTermination(r, options, consumerProtection);
  r.defineEvent(CHECKOUT_CONSENT_RECORDED_EVENT_SHORT, checkoutConsentRecordedPayloadSchema, {
    piiFields: "none",
  });
  r.defineEvent(CONTRACT_CONFIRMATION_ISSUED_EVENT_SHORT, contractConfirmationIssuedPayloadSchema, {
    piiFields: "none",
  });
  r.writeHandler(createIssueContractConfirmationHandler(options, consumerProtection));
  r.writeHandler(createRecordChargeConsentHandler(consumerProtection));

  // A charge on a running contract has no later event carrying its consentId; the consent
  // event itself starts the mail.
  r.job({
    name: "confirm-on-charge-consent",
    trigger: { on: CHECKOUT_CONSENT_RECORDED_EVENT_QN },
    runIn: "worker",
    handler: async (payload, ctx) => {
      const consentId = payload["consentId"];
      // skip: a checkout consent, confirmed once the checkout's own events arrive
      if (payload["isChargeOnRunningContract"] !== true || typeof consentId !== "string") return;
      const result = await ctx.dispatch.write(
        SubscriptionFoundationHandlers.issueContractConfirmation,
        { consentId, sourceAggregateId: subscriptionAggregateId(ctx.systemUser.tenantId) },
      );
      if (!result.isSuccess) {
        throw new Error(
          `billing-foundation:confirm-on-charge-consent: issue-contract-confirmation failed: ${JSON.stringify(result.error)}`,
        );
      }
    },
  });

  // The consent is recorded before the buyer pays; the mail goes out once a
  // later event for the same consentId shows the contract is live. The jobs
  // are at-least-once, the handler's append makes the mail once-only.
  for (const trigger of CONFIRMATION_TRIGGERS) {
    r.job({
      name: trigger.jobName,
      trigger: { on: trigger.eventQn },
      runIn: "worker",
      handler: async (payload, ctx) => {
        const consentId = payload["consentId"];
        // skip: trigger event carries no consent to confirm
        if (typeof consentId !== "string" || consentId.length === 0) return;
        const isSubscriptionEvent = trigger.stream === "subscription";
        // skip: subscription not live yet, a later event confirms
        if (isSubscriptionEvent && !isConfirmableSubscriptionStatus(payload["status"])) return;

        // The tenant comes from the stored trigger event (the job's system
        // user), never from payload data.
        const tenantId = ctx.systemUser.tenantId;
        const currentPeriodEndIso = payload["currentPeriodEndIso"];
        const result = await ctx.dispatch.write(
          SubscriptionFoundationHandlers.issueContractConfirmation,
          {
            consentId,
            sourceAggregateId: isSubscriptionEvent
              ? subscriptionAggregateId(tenantId)
              : paymentAggregateId(tenantId),
            ...(typeof currentPeriodEndIso === "string" && { currentPeriodEndIso }),
          },
        );
        if (!result.isSuccess) {
          throw new Error(
            `billing-foundation:${trigger.jobName}: issue-contract-confirmation failed: ${JSON.stringify(result.error)}`,
          );
        }
      },
    });
  }
}
