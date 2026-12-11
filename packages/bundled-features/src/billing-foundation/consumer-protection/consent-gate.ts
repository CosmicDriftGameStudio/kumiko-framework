// Consent gate shared by start-plan-checkout and create-checkout-session:
// validate + prepare before the provider call, record only after it succeeded.

import { createHash } from "node:crypto";
import { type HandlerContext, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  reraiseAsKumikoError,
  UnprocessableError,
} from "@cosmicdrift/kumiko-framework/errors";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import {
  requireTemplateResolver,
  TEXT_BLOCK_KIND,
  TemplateNotFoundError,
} from "../../template-resolver/index.ts";
import { paymentAggregateId, subscriptionAggregateId } from "../aggregate-id.ts";
import {
  CHECKOUT_CONSENT_RECORDED_EVENT_QN,
  type CheckoutConsentRecordedPayload,
  checkoutConsentRecordedPayloadSchema,
  PAYMENT_AGGREGATE_TYPE,
  SUBSCRIPTION_AGGREGATE_TYPE,
} from "../events.ts";
import type { ConsumerProtectionOptions, ProviderPrice } from "../types.ts";
import { SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  consentTextVersion,
  documentsAcknowledgementTextFor,
  resolveConsentLocale,
  submitMessageFor,
} from "./consent-text.ts";

export type CheckoutMode = "subscription" | "payment";

// Optional at the schema level so a missing/unchecked consent reaches
// prepareConsent and fails as 422 consent_required, not as a zod 400.
export const consentPayloadSchema = z
  .object({
    earlyPerformanceRequested: z.boolean(),
    withdrawalLossAcknowledged: z.boolean(),
    documentsAcknowledged: z.boolean().optional(),
    consentTextVersion: z.string().min(1).max(64),
    locale: z.string().min(2).max(35),
  })
  .strict();
export type ConsentPayload = z.infer<typeof consentPayloadSchema>;

export type PreparedConsent = {
  readonly consentId: string;
  readonly mode: CheckoutMode;
  readonly locale: string;
  readonly submitMessage: string;
  readonly consentTextVersion: string;
  readonly documentsAcknowledged: boolean;
  readonly termsHash: string;
  readonly termsTemplateVersion: number;
};

export type OrderItem = {
  readonly labelKey: string;
  readonly params?: Readonly<Record<string, string | number>>;
};

// Bounds come from the event schema the label ends up in, so an app label that
// passes here cannot fail the append after the provider session exists.
const orderItemSchema = z.object({
  labelKey: checkoutConsentRecordedPayloadSchema.shape.itemLabelKey.unwrap(),
  params: checkoutConsentRecordedPayloadSchema.shape.itemLabelParams,
});

/** Throws an InternalError (an app configuration fault, not a buyer error) for a
 *  label the consent event could not store. */
export function assertValidOrderItem(item: OrderItem | undefined, priceId: string): void {
  // skip: subscription checkouts have no one-off order item
  if (item === undefined) return;
  const parsed = orderItemSchema.safeParse(item);
  if (!parsed.success) {
    throw new InternalError({
      message: `billing-foundation: consumerProtection.oneOffItemLabel returned an invalid label for priceId "${priceId}": ${parsed.error.message}`,
    });
  }
}

export type ConsentPriceDetails = {
  readonly tier: string | null;
  readonly priceId: string;
  readonly price: Pick<
    ProviderPrice,
    "unitAmount" | "currency" | "interval" | "intervalCount"
  > | null;
  readonly orderItem?: OrderItem;
  readonly providerName?: string;
  /** Set by requireChargeConsent: the contract already runs, so the confirmation mail follows the consent event itself. */
  readonly isChargeOnRunningContract?: boolean;
};

export async function prepareConsent(
  ctx: HandlerContext,
  options: ConsumerProtectionOptions,
  consent: ConsentPayload | undefined,
  mode: CheckoutMode,
  providerName?: string,
): Promise<PreparedConsent> {
  const documentsRequired = options.documentsAcknowledgement === true;
  if (
    !consent?.earlyPerformanceRequested ||
    !consent.withdrawalLossAcknowledged ||
    (documentsRequired && consent.documentsAcknowledged !== true)
  ) {
    throw new UnprocessableError("consent_required", {
      i18nKey: "billing-foundation.errors.consentRequired",
      message: "billing-foundation: all consent flags must be true to start a checkout",
    });
  }
  const locale = resolveConsentLocale(consent.locale);
  const documentsText = documentsAcknowledgementTextFor(options, locale, providerName);
  if (consent.consentTextVersion !== consentTextVersion(locale, documentsText)) {
    throw new UnprocessableError("consent_text_outdated", {
      i18nKey: "billing-foundation.errors.consentTextOutdated",
      message: `billing-foundation: consent text version "${consent.consentTextVersion}" is not current for locale "${locale}"`,
    });
  }

  const resolver = requireTemplateResolver(ctx, "billing-foundation");
  let terms: Awaited<ReturnType<typeof resolver.resolveTemplate>>;
  try {
    terms = await resolver.resolveTemplate({
      tenantId: SYSTEM_TENANT_ID,
      slug: options.termsTextBlock,
      kind: TEXT_BLOCK_KIND,
      locale,
    });
  } catch (error) {
    if (error instanceof TemplateNotFoundError) {
      throw new UnprocessableError("terms_unavailable", {
        i18nKey: "billing-foundation.errors.termsUnavailable",
        message: `billing-foundation: terms text block "${options.termsTextBlock}" could not be resolved`,
        cause: error,
      });
    }
    throw error;
  }

  return {
    consentId: generateId(),
    mode,
    locale,
    submitMessage: submitMessageFor(locale, mode, options.addressForm),
    consentTextVersion: consent.consentTextVersion,
    documentsAcknowledged: documentsRequired,
    termsHash: createHash("sha256").update(terms.content).digest("hex"),
    termsTemplateVersion: terms.version,
  };
}

export function consentCheckoutFields(prepared: PreparedConsent): {
  readonly consentId: string;
  readonly locale: string;
  readonly submitMessage: string;
} {
  return {
    consentId: prepared.consentId,
    locale: prepared.locale,
    submitMessage: prepared.submitMessage,
  };
}

export async function recordConsent(
  ctx: HandlerContext,
  prepared: PreparedConsent,
  details: ConsentPriceDetails,
): Promise<void> {
  const payload: CheckoutConsentRecordedPayload = {
    consentId: prepared.consentId,
    mode: prepared.mode,
    tier: details.tier,
    priceId: details.priceId,
    unitAmount: details.price?.unitAmount ?? null,
    currency: details.price?.currency ?? null,
    interval: details.price?.interval ?? null,
    intervalCount: details.price?.intervalCount ?? null,
    consentTextVersion: prepared.consentTextVersion,
    ...(prepared.documentsAcknowledged && { documentsAcknowledged: true }),
    termsHash: prepared.termsHash,
    termsTemplateVersion: prepared.termsTemplateVersion,
    locale: prepared.locale,
    actorUserId: String(ctx.user.id),
    ...(details.providerName !== undefined && { providerName: details.providerName }),
    ...(details.isChargeOnRunningContract && { isChargeOnRunningContract: true }),
    ...(details.orderItem && {
      itemLabelKey: details.orderItem.labelKey,
      ...(details.orderItem.params && { itemLabelParams: details.orderItem.params }),
    }),
  };
  const tenantId = ctx.user.tenantId;
  const isSubscription = prepared.mode === "subscription";
  await ctx.events.unsafeAppend({
    aggregateId: isSubscription ? subscriptionAggregateId(tenantId) : paymentAggregateId(tenantId),
    aggregateType: isSubscription ? SUBSCRIPTION_AGGREGATE_TYPE : PAYMENT_AGGREGATE_TYPE,
    type: CHECKOUT_CONSENT_RECORDED_EVENT_QN,
    payload,
    blindAppendReason:
      "a recorded consent is the evidence of what the user accepted at submit time; later stream events do not change what was accepted",
  });
}

/** What an app says about a charge outside a checkout. Amount, currency and interval are not part
 *  of it: the handler reads them from the provider's live price for `priceId`. */
export type ChargeDetails = {
  readonly tier: string | null;
  /** Decided by the app on the server, never taken from the client request: the consent
   *  proves the price that is charged only if the same priceId is charged. */
  readonly priceId: string;
  readonly providerName: string;
  readonly orderItem?: OrderItem;
};

const chargeConsentResultSchema = z.object({ consentId: z.string().min(1) });

/** Consent for an extra charge on a running subscription that is not a checkout (e.g. raising a
 *  Stripe quantity). Call it from the app's write handler BEFORE the provider call: it throws the
 *  checkout's 422 errors (consent_required, consent_text_outdated, terms_unavailable) and records
 *  the consent event in the handler's transaction, so a failing provider call rolls it back. The
 *  confirmation mail follows on its own. Needs `consumerProtection` on billing-foundation. */
export async function requireChargeConsent(
  ctx: HandlerContext,
  consent: ConsentPayload | undefined,
  details: ChargeDetails,
): Promise<{ readonly consentId: string }> {
  const result = await ctx.dispatch.write(SubscriptionFoundationHandlers.recordChargeConsent, {
    ...(consent !== undefined && { consent }),
    ...details,
  });
  if (!result.isSuccess) throw reraiseAsKumikoError(result.error);
  return chargeConsentResultSchema.parse(result.data);
}
