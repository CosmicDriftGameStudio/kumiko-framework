import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { BILLING_FOUNDATION_FEATURE } from "../web/constants.ts";

/** How German consumer-facing texts address the customer: "du" or "Sie". */
export type ConsumerAddressForm = "informal" | "formal";

export const DEFAULT_CONSUMER_ADDRESS_FORM: ConsumerAddressForm = "informal";

const CONSUMER_ADDRESS_FORMS = ["informal", "formal"] as const;

/** The `consumerProtection.addressForm` the app gave billing-foundation, read from the feature's
 *  exports so request-time code (public pages) shares the one configured value. */
export function configuredConsumerAddressForm(registry: Registry): ConsumerAddressForm | undefined {
  const exported = propertyOf(
    registry.getFeature(BILLING_FOUNDATION_FEATURE)?.exports,
    "consumerProtectionAddressForm",
  );
  return isOneOf(CONSUMER_ADDRESS_FORMS, exported) ? exported : undefined;
}
