import { defineWriteHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, RateLimitError } from "@cosmicdrift/kumiko-framework/errors";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import * as z from "zod";
import { DeliveryHandlers, type FeedbackOutcome } from "../delivery/index.ts";
import { whatsappMessageAggregateId, whatsappStatusAggregateId } from "./aggregate-id.ts";
import {
  type MessageReceivedPayload,
  type RecordStatusInput,
  receiveMessageInputSchema,
  recordStatusInputSchema,
  type StatusUpdatedPayload,
  type ThrottledPayload,
  WHATSAPP_MESSAGE_AGGREGATE_TYPE,
  WHATSAPP_MESSAGE_RECEIVED_EVENT_QN,
  WHATSAPP_STATUS_AGGREGATE_TYPE,
  WHATSAPP_STATUS_UPDATED_EVENT_QN,
  WHATSAPP_THROTTLED_EVENT_QN,
} from "./events.ts";
import type { ResolvedWhatsappOptions } from "./options.ts";
import {
  encryptWhatsappPii,
  type WhatsappPiiField,
  WhatsappPiiFields,
  type WhatsappStreamSubject,
} from "./pii.ts";

const WHATSAPP_STREAM_LOCK_NAMESPACE = 0x77616d73;

export type InboundOutcome = "stored" | "duplicate" | "throttled";

type InboundResult = {
  readonly isSuccess: true;
  readonly data: { readonly outcome: InboundOutcome };
};

const OUTCOME_STORED: InboundResult = { isSuccess: true, data: { outcome: "stored" } };
const OUTCOME_DUPLICATE: InboundResult = { isSuccess: true, data: { outcome: "duplicate" } };
const OUTCOME_THROTTLED: InboundResult = { isSuccess: true, data: { outcome: "throttled" } };

async function encryptOptionalWhatsappPii(
  tenantId: TenantId,
  stream: WhatsappStreamSubject,
  field: WhatsappPiiField,
  value: string | null,
  requestId: string,
): Promise<string | null> {
  return value === null
    ? null
    : await encryptWhatsappPii(tenantId, stream, field, value, requestId);
}

type LimitContext = Pick<HandlerContext, "services" | "rateLimitDigest">;

// Counts one message against every per-sender window. Only a RateLimitError means "throttled";
// anything else (Redis down, bad config) propagates so the webhook answers 5xx and Meta redelivers.
// A one-token marker bucket per wamid makes the charge once-only across failed rounds and
// concurrent deliveries. The marker is taken before the charge: a crash in between loses one
// charge, never doubles one. A redelivery after a throttled-then-failed attempt skips the charge.
// ponytail: that redelivery also skips the throttle decision (RateLimitResolver cannot read without
// consuming), so at most one message per failed round gets past the limit; upgrade: add a peek.
async function chargeSender(
  ctx: LimitContext,
  options: ResolvedWhatsappOptions,
  tenantId: TenantId,
  sender: string,
  wamid: string,
): Promise<RateLimitError | null> {
  if (options.senderRateLimits.length === 0) return null;
  const { rateLimit } = ctx.services;
  const digest = ctx.rateLimitDigest;
  if (!rateLimit || !digest) {
    throw new InternalError({
      message: "channel-whatsapp: the per-sender limit needs a rate limiter and a digest key",
    });
  }
  const markerWindowSeconds = Math.max(...options.senderRateLimits.map((l) => l.windowSeconds));
  try {
    // Digest: a wamid can encode the sender's phone number.
    await rateLimit.enforce(`whatsapp-inbound-charged:${tenantId}:${digest(wamid)}`, {
      limit: 1,
      windowSeconds: markerWindowSeconds,
    });
  } catch (error) {
    if (error instanceof RateLimitError) return null;
    throw error;
  }
  const senderKey = `whatsapp-inbound:${tenantId}:${digest(sender)}`;
  try {
    await rateLimit.enforceAll(
      options.senderRateLimits.map(({ limit, windowSeconds }) => ({
        bucket: `${senderKey}:${windowSeconds}s`,
        config: { limit, windowSeconds },
      })),
    );
    return null;
  } catch (error) {
    if (error instanceof RateLimitError) return error;
    throw error;
  }
}

export function createReceiveMessageHandler(options: ResolvedWhatsappOptions) {
  return defineWriteHandler({
    name: "receive-message",
    schema: receiveMessageInputSchema,
    access: { roles: ["SystemAdmin"] },
    rateLimit: options.rateLimit,
    agent: { expose: false },
    description:
      "Stores one inbound WhatsApp message verified by the webhook route as a message-received event; a redelivered wamid is a duplicate, a sender over its limit becomes a throttled event.",
    handler: async (event, ctx) => {
      const input = event.payload;
      const tenantId = event.user.tenantId;
      const aggregateId = whatsappMessageAggregateId(tenantId, input.wamid);
      // The lock keeps the empty-stream check below true until the append; expectedVersion 0 backstops it.
      await ctx.db.advisoryXactLock(WHATSAPP_STREAM_LOCK_NAMESPACE, aggregateId);

      // Dedupe before the limit: Meta's redeliveries must not use up the sender's budget.
      if ((await ctx.events.load(aggregateId)).length > 0) return OUTCOME_DUPLICATE;

      // The phone number keeps its bucket; a sender without one is counted by business-scoped user id.
      const sender = input.from ?? input.fromUserId;
      if (sender === null) {
        throw new InternalError({ message: "channel-whatsapp: the message has no sender" });
      }
      const throttle = await chargeSender(ctx, options, tenantId, sender, input.wamid);
      const requestId = `channel-whatsapp:receive-message:${aggregateId}`;
      const stream = { aggregateType: WHATSAPP_MESSAGE_AGGREGATE_TYPE, aggregateId };
      const encrypt = (field: WhatsappPiiField, value: string | null) =>
        encryptOptionalWhatsappPii(tenantId, stream, field, value, requestId);
      const from = await encrypt(
        throttle ? WhatsappPiiFields.throttledFrom : WhatsappPiiFields.receivedFrom,
        input.from,
      );
      const fromUserId = await encrypt(
        throttle ? WhatsappPiiFields.throttledFromUserId : WhatsappPiiFields.receivedFromUserId,
        input.fromUserId,
      );

      if (throttle) {
        const payload: ThrottledPayload = {
          phoneNumberId: input.phoneNumberId,
          wamid: input.wamid,
          from,
          fromUserId,
          timestampIso: input.timestampIso,
          retryAfterSeconds: throttle.details.retryAfterSeconds,
        };
        const appended = await ctx.events.tryAppend({
          aggregateId,
          aggregateType: WHATSAPP_MESSAGE_AGGREGATE_TYPE,
          type: WHATSAPP_THROTTLED_EVENT_QN,
          payload,
          expectedVersion: 0,
        });
        return appended.ok ? OUTCOME_THROTTLED : OUTCOME_DUPLICATE;
      }

      const payload: MessageReceivedPayload = {
        phoneNumberId: input.phoneNumberId,
        wamid: input.wamid,
        from,
        fromUserId,
        sharedPhone: await encrypt(WhatsappPiiFields.receivedSharedPhone, input.sharedPhone),
        timestampIso: input.timestampIso,
        messageType: input.messageType,
        text: await encrypt(WhatsappPiiFields.receivedText, input.text),
        buttonPayload: await encrypt(WhatsappPiiFields.receivedButtonPayload, input.buttonPayload),
        contextWamid: input.contextWamid,
        mediaId: input.mediaId,
        mimeType: input.mimeType,
      };
      const appended = await ctx.events.tryAppend({
        aggregateId,
        aggregateType: WHATSAPP_MESSAGE_AGGREGATE_TYPE,
        type: WHATSAPP_MESSAGE_RECEIVED_EVENT_QN,
        payload,
        expectedVersion: 0,
      });
      return appended.ok ? OUTCOME_STORED : OUTCOME_DUPLICATE;
    },
  });
}

const FEEDBACK_OUTCOME_BY_STATUS: Readonly<
  Partial<Record<RecordStatusInput["status"], FeedbackOutcome>>
> = { delivered: "delivered", read: "delivered", failed: "undeliverable" };

const attemptIdSchema = z.string().uuid();

type FeedbackContext = Pick<HandlerContext, "dispatch">;

// Only a message sent by the delivery channel carries an attempt id; the delivery handler answers
// unknown_attempt for an id of another tenant, so a tenant with its own app secret cannot touch foreign attempts.
async function reportToDeliveryAttempt(
  ctx: FeedbackContext,
  tenantId: TenantId,
  input: RecordStatusInput,
  statusAggregateId: string,
): Promise<void> {
  const outcome = FEEDBACK_OUTCOME_BY_STATUS[input.status];
  const attemptId = attemptIdSchema.safeParse(input.callbackData);
  if (outcome === undefined || !attemptId.success) return;
  const reported = await ctx.dispatch.write(DeliveryHandlers.recordMailFeedback, {
    deliveryAttemptId: attemptId.data,
    outcome,
    blocksAddress: false,
    // The wamid may be longer than the feedback schema allows; the status stream id is a fixed-length uuid.
    providerEventId: statusAggregateId,
    expectTenantId: tenantId,
    expectChannel: "whatsapp",
  });
  if (!reported.isSuccess) {
    throw new InternalError({
      message: "channel-whatsapp: the delivery system refused the status report of an attempt",
    });
  }
}

export function createRecordStatusHandler(options: ResolvedWhatsappOptions) {
  return defineWriteHandler({
    name: "record-status",
    schema: recordStatusInputSchema,
    access: { roles: ["SystemAdmin"] },
    rateLimit: options.rateLimit,
    agent: { expose: false },
    description:
      "Stores one delivery status (sent, delivered, read, failed) of an outbound WhatsApp message as a status-updated event; a repeated status of the same wamid is a duplicate.",
    handler: async (event, ctx) => {
      const input = event.payload;
      if (input.recipient === null && input.recipientUserId === null) {
        throw new InternalError({ message: "channel-whatsapp: the status has no recipient" });
      }
      const tenantId = event.user.tenantId;
      const aggregateId = whatsappStatusAggregateId(
        tenantId,
        input.wamid,
        input.status,
        input.rawStatus,
      );
      // The lock keeps the empty-stream check below true until the append; expectedVersion 0 backstops it.
      await ctx.db.advisoryXactLock(WHATSAPP_STREAM_LOCK_NAMESPACE, aggregateId);
      if ((await ctx.events.load(aggregateId)).length > 0) {
        if (options.delivery !== undefined)
          await reportToDeliveryAttempt(ctx, tenantId, input, aggregateId);
        return OUTCOME_DUPLICATE;
      }

      const stream = { aggregateType: WHATSAPP_STATUS_AGGREGATE_TYPE, aggregateId };
      const requestId = `channel-whatsapp:record-status:${aggregateId}`;
      const encrypt = (field: WhatsappPiiField, value: string | null) =>
        encryptOptionalWhatsappPii(tenantId, stream, field, value, requestId);
      const payload: StatusUpdatedPayload = {
        phoneNumberId: input.phoneNumberId,
        wamid: input.wamid,
        status: input.status,
        timestampIso: input.timestampIso,
        recipient: await encrypt(WhatsappPiiFields.statusRecipient, input.recipient),
        recipientUserId: await encrypt(
          WhatsappPiiFields.statusRecipientUserId,
          input.recipientUserId,
        ),
        errorCode: input.errorCode,
      };
      const appended = await ctx.events.tryAppend({
        aggregateId,
        aggregateType: WHATSAPP_STATUS_AGGREGATE_TYPE,
        type: WHATSAPP_STATUS_UPDATED_EVENT_QN,
        payload,
        expectedVersion: 0,
      });
      if (options.delivery !== undefined)
        await reportToDeliveryAttempt(ctx, tenantId, input, aggregateId);
      return appended.ok ? OUTCOME_STORED : OUTCOME_DUPLICATE;
    },
  });
}
