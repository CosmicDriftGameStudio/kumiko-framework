// Behind requireChargeConsent: the consent event belongs to this feature, so an app handler cannot
// append it itself and dispatches here. dispatchOnly keeps it off HTTP; it runs as the calling user
// in the caller's transaction. Amount, currency and interval come from the provider's live price,
// never from the caller, so the stored evidence matches what is charged.

import { defineWriteHandler, type WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { findProviderPlugin } from "../checkout-core.ts";
import {
  consentPayloadSchema,
  prepareConsent,
  recordConsent,
} from "../consumer-protection/consent-gate.ts";
import type { ConsumerProtectionOptions } from "../types.ts";
import { lookupPrice } from "./create-checkout-session.write.ts";

const schema = z
  .object({
    consent: consentPayloadSchema.optional(),
    tier: z.string().min(1).max(50).nullable(),
    priceId: z.string().min(1).max(200),
    providerName: z.string().min(1).max(100),
    orderItem: z
      .object({
        labelKey: z.string().min(1).max(200),
        params: z.record(z.string(), z.union([z.string().max(100), z.number()])).optional(),
      })
      .optional(),
  })
  .strict();

export function createRecordChargeConsentHandler(consumerProtection: ConsumerProtectionOptions) {
  return defineWriteHandler({
    name: "record-charge-consent",
    agent: { expose: false },
    dispatchOnly: true,
    schema,
    access: {
      openToAll: {
        reason:
          "dispatchOnly: only requireChargeConsent reaches it, as the calling user of an app handler whose own access rule decides who may be charged",
      },
    },
    handler: async (event, ctx): Promise<WriteResult<{ readonly consentId: string }>> => {
      const { consent, tier, priceId, providerName, orderItem } = event.payload;
      const provider = findProviderPlugin(ctx, providerName);
      if (!provider) {
        throw new UnprocessableError("unknown_price", {
          i18nKey: "billing-foundation.errors.unknownPrice",
          message: `billing-foundation: provider "${providerName}" is not registered`,
        });
      }
      const price = await lookupPrice(ctx, provider.plugin, providerName, priceId);
      const prepared = await prepareConsent(
        ctx,
        consumerProtection,
        consent,
        "subscription",
        providerName,
      );
      await recordConsent(
        ctx,
        prepared,
        { tier, priceId, price, providerName, ...(orderItem && { orderItem }) },
        true,
      );
      return { isSuccess: true as const, data: { consentId: prepared.consentId } };
    },
  });
}
