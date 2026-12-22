import type { DeliveryErrorCode } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  type ChannelContext,
  ChannelDeferredError,
  type DeliveryChannel,
} from "../delivery/index.ts";
import { WHATSAPP_CHANNEL_NAME, WHATSAPP_THROTTLE_META_CODES } from "./constants.ts";
import type { WhatsappClient, WhatsappSendFailure } from "./graph-client.ts";

export type PhoneNumberIdOf = (
  db: ChannelContext["db"],
  tenant: { readonly tenantId: ChannelContext["tenantId"] },
) => Promise<string | null>;

export type WhatsappDeliveryOptions = {
  // The sending number of the WhatsApp Business account. A function resolves it per tenant, for apps
  // where each tenant has its own Meta app and number; null means the tenant has none (the send fails
  // as missing_credentials).
  readonly phoneNumberId: string | PhoneNumberIdOf;
  // The delivery core has no phone field: this returns the number of a person with an account, or null.
  readonly resolvePhone?: (
    db: ChannelContext["db"],
    recipient: { readonly tenantId: ChannelContext["tenantId"]; readonly userId: string },
  ) => Promise<string | null>;
};

// What `templates.whatsapp` returns under `template`: the approved Meta template, its language and its placeholders.
const whatsappTemplateSchema = z.object({
  name: z.string().min(1),
  language: z.string().min(1),
  parameters: z.array(z.string()).optional(),
  quickReplyPayloads: z.array(z.string()).optional(),
});

function failureCodeOf(failure: WhatsappSendFailure): DeliveryErrorCode {
  switch (failure.code) {
    case "invalid_recipient":
      return "invalid_address";
    case "rejected":
      return `http_${failure.httpStatus}`;
    case "missing_credentials":
    case "host_not_allowed":
    case "timeout":
      return failure.code;
    case "unreachable":
    case "connection_lost":
      return "network_error";
    case "invalid_response":
      return "unexpected_response";
    case "invalid_message":
      return "render_failed";
    case "invalid_phone_number_id":
      return "channel_error";
  }
}

const THROTTLE_DELAY_MS = 5 * 60_000;

// Meta reports most limits as HTTP 400 with a specific code, so the code counts as well as the status.
function isThrottled(sent: WhatsappSendFailure): boolean {
  if (sent.code !== "rejected") return false;
  return (
    sent.httpStatus === 429 ||
    (sent.metaCode !== null && WHATSAPP_THROTTLE_META_CODES.includes(sent.metaCode))
  );
}

// Meta server errors may pass on the next try; other rejections will not.
function isTransientFailure(sent: WhatsappSendFailure): boolean {
  if (sent.code === "timeout" || sent.code === "unreachable" || sent.code === "connection_lost") {
    return true;
  }
  return sent.code === "rejected" && sent.httpStatus >= 500;
}

// The retried attempt records no provider detail, so this line is the only trace of it.
// Number and response text stay out of the log.
function logRetriedSend(sent: WhatsappSendFailure, ctx: ChannelContext): void {
  // skip: a final failure is recorded on the attempt itself
  if (!isThrottled(sent) && !isTransientFailure(sent)) return;
  ctx.log?.warn("whatsapp send will be retried", {
    code: sent.code,
    ...(sent.code === "rejected" && {
      httpStatus: sent.httpStatus,
      ...(sent.metaCode !== null && { metaCode: sent.metaCode }),
    }),
    deliveryAttemptId: ctx.deliveryAttemptId,
  });
}

async function phoneNumberIdOf(
  source: string | PhoneNumberIdOf,
  ctx: ChannelContext,
): Promise<string | null> {
  return typeof source === "string" ? source : source(ctx.db, { tenantId: ctx.tenantId });
}

export function createWhatsappDeliveryChannel(args: {
  readonly client: WhatsappClient;
  readonly phoneNumberId: string | PhoneNumberIdOf;
  readonly resolvePhone?: WhatsappDeliveryOptions["resolvePhone"];
}): DeliveryChannel {
  const { client, phoneNumberId: phoneNumberIdSource, resolvePhone } = args;
  return {
    name: WHATSAPP_CHANNEL_NAME,
    mode: "queued",
    ...(resolvePhone !== undefined && {
      resolve: (userId: string, ctx: ChannelContext) =>
        resolvePhone(ctx.db, { tenantId: ctx.tenantId, userId }),
    }),
    async send(address, message, ctx) {
      // A message without any WhatsApp template was never meant for this channel.
      if (message.data?.["template"] === undefined) {
        return { status: "skipped", error: "channel_not_allowed", address };
      }
      const template = whatsappTemplateSchema.safeParse(message.data["template"]);
      if (!template.success) return { status: "failed", error: "render_failed", address };
      const { name, language, parameters, quickReplyPayloads } = template.data;
      const phoneNumberId = await phoneNumberIdOf(phoneNumberIdSource, ctx);
      if (phoneNumberId === null)
        return { status: "failed", error: "missing_credentials", address };
      const sent = await client.sendTemplate(
        { tenantId: ctx.tenantId, secrets: ctx.secrets },
        {
          phoneNumberId,
          to: address,
          templateName: name,
          languageCode: language,
          ...(parameters !== undefined && { bodyParameters: parameters }),
          ...(quickReplyPayloads !== undefined && { quickReplyPayloads }),
          ...(ctx.deliveryAttemptId !== undefined && { callbackData: ctx.deliveryAttemptId }),
        },
      );
      if (!sent.ok) logRetriedSend(sent, ctx);
      // A throttled account needs minutes, more than the job's retries cover.
      if (!sent.ok && isThrottled(sent)) {
        throw new ChannelDeferredError(THROTTLE_DELAY_MS);
      }
      // Throwing makes the delivery job try again; the retry carries the same attempt id.
      if (!sent.ok && isTransientFailure(sent)) {
        throw new Error("send_failed");
      }
      if (!sent.ok) return { status: "failed", error: failureCodeOf(sent), address };
      return { status: "sent", confirmed: false, address };
    },
  };
}
