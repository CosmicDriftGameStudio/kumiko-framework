import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import {
  CONTRACT_TERMINATION_DECLARED_EVENT_QN,
  CONTRACT_TERMINATION_DECLARED_EVENT_SHORT,
  CONTRACT_TERMINATION_REQUESTED_EVENT_SHORT,
  CONTRACT_TERMINATION_REVOKED_EVENT_SHORT,
  CONTRACT_TERMINATION_UNMATCHED_EVENT_SHORT,
  contractTerminationDeclaredPayloadSchema,
  contractTerminationRequestedPayloadSchema,
  contractTerminationRevokedPayloadSchema,
  contractTerminationUnmatchedPayloadSchema,
} from "../events.ts";
import type { ConsumerProtectionOptions, ResolvedBillingFoundationOptions } from "../types.ts";
import { SubscriptionCancelTimings, SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  createDeclareContractTerminationHandler,
  createRecordContractTerminationHandler,
  createRecordUnmatchedContractTerminationHandler,
  createTerminableSubscriptionQuery,
} from "./termination-record.ts";
import {
  createRequestContractTerminationHandler,
  createTerminateContractHandler,
} from "./termination-request.ts";
import {
  createRecordContractTerminationRevocationHandler,
  createRevokeContractTerminationHandler,
} from "./termination-revoke.ts";

export function registerContractTermination(
  r: FeatureRegistrar,
  options: ResolvedBillingFoundationOptions,
  consumerProtection: ConsumerProtectionOptions,
): void {
  r.defineEvent(
    CONTRACT_TERMINATION_REQUESTED_EVENT_SHORT,
    contractTerminationRequestedPayloadSchema,
    { piiFields: "none" },
  );
  r.defineEvent(
    CONTRACT_TERMINATION_DECLARED_EVENT_SHORT,
    contractTerminationDeclaredPayloadSchema,
    { piiFields: "none" },
  );
  r.defineEvent(CONTRACT_TERMINATION_REVOKED_EVENT_SHORT, contractTerminationRevokedPayloadSchema, {
    piiFields: "none",
  });
  r.defineEvent(
    CONTRACT_TERMINATION_UNMATCHED_EVENT_SHORT,
    contractTerminationUnmatchedPayloadSchema,
    { piiFields: "none" },
  );
  r.queryHandler(createTerminableSubscriptionQuery());
  r.writeHandler(createDeclareContractTerminationHandler());
  r.writeHandler(createRecordContractTerminationHandler(options, consumerProtection));
  r.writeHandler(createRecordUnmatchedContractTerminationHandler());
  r.writeHandler(createRequestContractTerminationHandler(options, consumerProtection));
  r.writeHandler(createTerminateContractHandler(options, consumerProtection));
  r.writeHandler(createRevokeContractTerminationHandler(options));
  r.writeHandler(createRecordContractTerminationRevocationHandler(options, consumerProtection));

  // The provider cancel of a public declaration runs here, not in the
  // request: matched and unmatched requests then do the same work and the
  // response time does not tell whether the email belongs to a customer.
  // The tenant comes from the stored trigger event (the job's system user).
  // Every declaration appends to the same subscription stream, so parallel runs
  // and a declaration arriving mid-run hit version conflicts. Sequential runs
  // rule out the first; a retry re-reads the stream and the requestId check in
  // record-contract-termination keeps it from recording twice.
  r.job({
    name: "cancel-on-public-termination-declared",
    trigger: { on: CONTRACT_TERMINATION_DECLARED_EVENT_QN },
    runIn: "worker",
    concurrency: "sequential",
    retries: 3,
    backoff: "exponential",
    handler: async (payload, ctx) => {
      const declared = contractTerminationDeclaredPayloadSchema.safeParse(payload);
      // skip: trigger event carries no usable declaration
      if (!declared.success) return;
      const result = await ctx.dispatch.write(
        SubscriptionFoundationHandlers.recordContractTermination,
        {
          requestId: declared.data.requestId,
          declarationType: declared.data.declarationType,
          terminationKind: declared.data.terminationKind,
          channel: "public",
          when:
            declared.data.declarationType === "withdrawal"
              ? "none"
              : SubscriptionCancelTimings.periodEnd,
          receivedAtIso: declared.data.receivedAtIso,
          locale: declared.data.locale,
        },
      );
      if (!result.isSuccess) {
        throw new Error(
          `billing-foundation:cancel-on-public-termination-declared: record-contract-termination failed: ${JSON.stringify(result.error)}`,
        );
      }
    },
  });
}
