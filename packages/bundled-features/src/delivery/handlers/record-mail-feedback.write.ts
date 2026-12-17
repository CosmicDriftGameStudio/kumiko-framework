import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  parseTenantId,
  SYSTEM_ROLE,
} from "@cosmicdrift/kumiko-framework/engine";
import { DeliveryHandlers, EMAIL_CHANNEL_NAME } from "../constants.ts";
import { deliveryAttemptsTable } from "../tables.ts";
import {
  type AttemptFeedbackResult,
  attemptFeedbackPayloadSchema,
  attemptFeedbackResultSchema,
} from "./apply-attempt-feedback.write.ts";

const FEEDBACK_ATTEMPT_LOOKUP_REASON =
  "a provider report names only the attempt id, so the owning tenant is looked up before the report is written onto that tenant's stream";

// Entry point for a mail provider's bounce and delivery reports. The attempt id comes from the
// X-Kumiko-Attempt header, so the report has no tenant of its own: this handler finds the attempt
// across tenants and hands the write to the attempt's tenant.
export const recordMailFeedbackWrite = defineWriteHandler<
  "recordMailFeedback",
  typeof attemptFeedbackPayloadSchema,
  AttemptFeedbackResult
>({
  name: "recordMailFeedback",
  schema: attemptFeedbackPayloadSchema,
  access: { roles: [SYSTEM_ROLE, ...access.systemAdmin] },
  // Called by a provider feedback route after it verified the provider's signature.
  agent: { expose: false },
  description:
    "Records a mail provider's report (delivered, undeliverable, mailbox full, spam) on the delivery attempt named by its id, blocks the address when asked, and ignores unknown or repeated reports; dispatched by a provider webhook, not meant for UI callers.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { deliveryAttemptId, ...report } = event.payload;
    const attempt = await fetchOne<{ id: string; tenantId: string; channel: string }>(
      ctx.systemDb.acknowledgeCrossTenant(FEEDBACK_ATTEMPT_LOOKUP_REASON),
      deliveryAttemptsTable,
      { id: deliveryAttemptId },
    );
    if (attempt === undefined || attempt.channel !== EMAIL_CHANNEL_NAME) {
      return { isSuccess: true, data: { outcome: "unknown_attempt" } };
    }
    const tenantId = parseTenantId(attempt.tenantId);
    if (tenantId === null) return { isSuccess: true, data: { outcome: "unknown_attempt" } };
    const applied = await ctx.dispatch.writeAs(
      createSystemUser(tenantId),
      DeliveryHandlers.applyAttemptFeedback,
      { deliveryAttemptId, ...report },
    );
    if (!applied.isSuccess) return applied;
    return { isSuccess: true, data: attemptFeedbackResultSchema.parse(applied.data) };
  },
});
