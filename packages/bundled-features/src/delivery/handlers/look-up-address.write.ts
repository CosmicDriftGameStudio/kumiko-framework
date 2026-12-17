import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import { DELIVERY_ADDRESS_LOOKED_UP_EVENT, DeliveryErrors } from "../constants.ts";

const lookUpPayloadSchema = z.object({
  address: z.string().email(),
  reason: z.string().trim().min(3).max(200),
});

// Turns an address into the hash the log is filtered by, and leaves a trace of who looked and
// why. The address itself is stored nowhere.
export function createLookUpAddressWrite(roles: readonly string[]) {
  return defineWriteHandler({
    name: "lookUpAddress",
    schema: lookUpPayloadSchema,
    access: { roles },
    agent: { expose: false },
    description:
      "Finds the delivery log entries of one mail address: returns the address's hash for the log filter and records who searched and why.",
    rateLimit: {
      disabled: true,
      reason:
        "an operator search of the delivery log, one call per search; " +
        "the trace event records each search and the L1 IP limit still applies",
    },
    handler: async (event, ctx) => {
      const addressHash = hashUnsubscribeAddress(event.payload.address);
      if (addressHash === undefined) {
        return unprocessable(
          DeliveryErrors.addressSearchNeedsKey,
          "delivery.errors.addressSearchNeedsKey",
        );
      }
      await ctx.events.unsafeAppend({
        aggregateId: crypto.randomUUID(),
        aggregateType: "delivery-address-lookup",
        type: DELIVERY_ADDRESS_LOOKED_UP_EVENT,
        payload: { addressHash, reason: event.payload.reason },
        expectedVersion: 0,
      });
      return { isSuccess: true, data: { addressHash } };
    },
  });
}
