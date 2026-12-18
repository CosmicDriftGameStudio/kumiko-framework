import {
  configuredPiiSubjectKms,
  decryptPiiValueForSubject,
  encryptPiiValueForSubject,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { WHATSAPP_MESSAGE_AGGREGATE_TYPE, WHATSAPP_STATUS_AGGREGATE_TYPE } from "./events.ts";

// Each stream (message or status) has its own record key: the retention job erases it after
// WHATSAPP_EVENT_RETENTION_DAYS, tenant destroy erases all of them. The field name is part of the
// ciphertext's AAD and must match between encrypt and decrypt.
export const WhatsappPiiFields = {
  receivedFrom: "channel-whatsapp.message-received.from",
  receivedFromUserId: "channel-whatsapp.message-received.fromUserId",
  receivedSharedPhone: "channel-whatsapp.message-received.sharedPhone",
  receivedText: "channel-whatsapp.message-received.text",
  receivedButtonPayload: "channel-whatsapp.message-received.buttonPayload",
  statusRecipient: "channel-whatsapp.status-updated.recipient",
  statusRecipientUserId: "channel-whatsapp.status-updated.recipientUserId",
  throttledFrom: "channel-whatsapp.throttled.from",
  throttledFromUserId: "channel-whatsapp.throttled.fromUserId",
} as const;

export type WhatsappPiiField = (typeof WhatsappPiiFields)[keyof typeof WhatsappPiiFields];

export type WhatsappStreamSubject = {
  readonly aggregateType:
    | typeof WHATSAPP_MESSAGE_AGGREGATE_TYPE
    | typeof WHATSAPP_STATUS_AGGREGATE_TYPE;
  readonly aggregateId: string;
};

export function whatsappStreamKeySubject(stream: WhatsappStreamSubject): SubjectId {
  return { kind: "record", entity: stream.aggregateType, id: stream.aggregateId };
}

/** Without a configured PII KMS the value passes through, like every other event-sourced inbound path. */
export async function encryptWhatsappPii(
  tenantId: TenantId,
  stream: WhatsappStreamSubject,
  field: WhatsappPiiField,
  value: string,
  requestId: string,
): Promise<string> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return value;
  return encryptPiiValueForSubject(
    kms,
    whatsappStreamKeySubject(stream),
    value,
    { requestId, tenantId },
    field,
  );
}

export async function decryptWhatsappPii(
  tenantId: TenantId,
  field: WhatsappPiiField,
  value: string,
): Promise<string> {
  const kms = configuredPiiSubjectKms();
  if (!kms) return value;
  return decryptPiiValueForSubject(
    kms,
    value,
    { requestId: `channel-whatsapp:decrypt:${field}`, tenantId },
    field,
  );
}

export type DecryptedWhatsappMessage = {
  // Null for a sender who hides the phone number; then `fromUserId` identifies them.
  readonly from: string | null;
  readonly fromUserId: string | null;
  // Only set for a contact the sender shared through the contact request button.
  readonly sharedPhone: string | null;
  readonly text: string | null;
  readonly buttonPayload: string | null;
};

export type DecryptedWhatsappStatus = {
  readonly recipient: string | null;
  readonly recipientUserId: string | null;
};
export type DecryptedWhatsappThrottled = {
  readonly from: string | null;
  readonly fromUserId: string | null;
};

async function decryptOptionalWhatsappPii(
  tenantId: TenantId,
  field: WhatsappPiiField,
  value: unknown,
): Promise<string | null> {
  return typeof value === "string" ? await decryptWhatsappPii(tenantId, field, value) : null;
}

/** Plaintext recipient of a `status-updated` event payload. */
export async function readWhatsappStatusPii(
  tenantId: TenantId,
  payload: unknown,
): Promise<DecryptedWhatsappStatus> {
  const recipient = propertyOf(payload, "recipient");
  const recipientUserId = propertyOf(payload, "recipientUserId");
  if (typeof recipient !== "string" && typeof recipientUserId !== "string") {
    throw new Error("channel-whatsapp: payload has no recipient");
  }
  return {
    recipient: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.statusRecipient,
      recipient,
    ),
    recipientUserId: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.statusRecipientUserId,
      recipientUserId,
    ),
  };
}

/** Plaintext sender of a `throttled` event payload. */
export async function readWhatsappThrottledPii(
  tenantId: TenantId,
  payload: unknown,
): Promise<DecryptedWhatsappThrottled> {
  const from = propertyOf(payload, "from");
  const fromUserId = propertyOf(payload, "fromUserId");
  if (typeof from !== "string" && typeof fromUserId !== "string") {
    throw new Error("channel-whatsapp: payload has no sender");
  }
  return {
    from: await decryptOptionalWhatsappPii(tenantId, WhatsappPiiFields.throttledFrom, from),
    fromUserId: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.throttledFromUserId,
      fromUserId,
    ),
  };
}

/**
 * Plaintext of the PII fields of a `message-received` event payload, for the consumer.
 * A tenant that was destroyed yields the erased sentinel instead of the value.
 */
export async function readWhatsappMessagePii(
  tenantId: TenantId,
  payload: unknown,
): Promise<DecryptedWhatsappMessage> {
  const from = propertyOf(payload, "from");
  const fromUserId = propertyOf(payload, "fromUserId");
  if (typeof from !== "string" && typeof fromUserId !== "string") {
    throw new Error("channel-whatsapp: payload has no sender");
  }
  return {
    from: await decryptOptionalWhatsappPii(tenantId, WhatsappPiiFields.receivedFrom, from),
    fromUserId: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.receivedFromUserId,
      fromUserId,
    ),
    sharedPhone: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.receivedSharedPhone,
      propertyOf(payload, "sharedPhone"),
    ),
    text: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.receivedText,
      propertyOf(payload, "text"),
    ),
    buttonPayload: await decryptOptionalWhatsappPii(
      tenantId,
      WhatsappPiiFields.receivedButtonPayload,
      propertyOf(payload, "buttonPayload"),
    ),
  };
}
