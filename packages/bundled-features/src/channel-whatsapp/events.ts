import { piiCiphertextMaxLengthFor } from "@cosmicdrift/kumiko-framework/crypto";
import * as z from "zod";
import {
  CHANNEL_WHATSAPP_FEATURE,
  WHATSAPP_BSUID_MAX_CHARS,
  WHATSAPP_BUTTON_PAYLOAD_MAX_CHARS,
  WHATSAPP_CALLBACK_DATA_MAX_CHARS,
  WHATSAPP_MESSAGE_TYPES,
  WHATSAPP_STATUS_KINDS,
  WHATSAPP_TEXT_MAX_CHARS,
} from "./constants.ts";

export const WHATSAPP_MESSAGE_AGGREGATE_TYPE = "whatsapp-message" as const;
export const WHATSAPP_STATUS_AGGREGATE_TYPE = "whatsapp-status" as const;

export const WHATSAPP_MESSAGE_RECEIVED_EVENT_SHORT = "message-received" as const;
export const WHATSAPP_STATUS_UPDATED_EVENT_SHORT = "status-updated" as const;
export const WHATSAPP_THROTTLED_EVENT_SHORT = "throttled" as const;

export const WHATSAPP_MESSAGE_RECEIVED_EVENT_QN =
  `${CHANNEL_WHATSAPP_FEATURE}:event:${WHATSAPP_MESSAGE_RECEIVED_EVENT_SHORT}` as const;
export const WHATSAPP_STATUS_UPDATED_EVENT_QN =
  `${CHANNEL_WHATSAPP_FEATURE}:event:${WHATSAPP_STATUS_UPDATED_EVENT_SHORT}` as const;
export const WHATSAPP_THROTTLED_EVENT_QN =
  `${CHANNEL_WHATSAPP_FEATURE}:event:${WHATSAPP_THROTTLED_EVENT_SHORT}` as const;

// The optional business-scoped user id fields came after events were already stored; those still fit.
// A further schema change needs its own decision.
export const WHATSAPP_MESSAGE_RECEIVED_COMPATIBLE_FINGERPRINTS = {
  from: ["7fc57c8d9c2b7664b7bd68caed8c68fc2450814dd8f7c4e75c11b879ff0a7e63"],
  to: "dd4ced14a911630e9c1b0593f620a118e2ba968e7d849bde1dc8a35155f8cc56",
} as const;
export const WHATSAPP_STATUS_UPDATED_COMPATIBLE_FINGERPRINTS = {
  from: ["cba016188aec7fd0c95709bfd1941f7fc3e5e6d6e10cb459edafae16c49c519e"],
  to: "7877955b5c393244522e51cb18ecf5ec6ddf44745d2a49b777e4f5c29f89b0a7",
} as const;
export const WHATSAPP_THROTTLED_COMPATIBLE_FINGERPRINTS = {
  from: ["94d843414cdfcac985fbd084dab890a81f8ae4c8d6ccabb01d252fba1c7040d9"],
  to: "5edbbee26fe5f7b4f0d2ec449a76e3fa4a8de5a8fd0819b22f0086a1dd75aee9",
} as const;

const E164_MAX_CHARS = 32;
export const WAMID_MAX_CHARS = 256;
export const PHONE_NUMBER_ID_MAX_CHARS = 64;
export const MIME_TYPE_MAX_CHARS = 255;
export const RAW_STATUS_MAX_CHARS = 64;

// What the webhook route hands to the write handlers: normalized, still plaintext.
export const receiveMessageInputSchema = z.object({
  phoneNumberId: z.string().min(1).max(PHONE_NUMBER_ID_MAX_CHARS),
  wamid: z.string().min(1).max(WAMID_MAX_CHARS),
  // Phone number; null when Meta sent only the business-scoped user id.
  from: z.string().min(1).max(E164_MAX_CHARS).nullable(),
  fromUserId: z.string().min(1).max(WHATSAPP_BSUID_MAX_CHARS).nullable().default(null),
  // The sender's own number, only when they shared it through the contact request button.
  sharedPhone: z.string().min(1).max(E164_MAX_CHARS).nullable().default(null),
  timestampIso: z.string().min(1),
  messageType: z.enum(WHATSAPP_MESSAGE_TYPES),
  text: z.string().max(WHATSAPP_TEXT_MAX_CHARS).nullable(),
  buttonPayload: z.string().max(WHATSAPP_BUTTON_PAYLOAD_MAX_CHARS).nullable(),
  contextWamid: z.string().max(WAMID_MAX_CHARS).nullable(),
  mediaId: z.string().max(WAMID_MAX_CHARS).nullable(),
  mimeType: z.string().max(MIME_TYPE_MAX_CHARS).nullable(),
});
export type ReceiveMessageInput = z.infer<typeof receiveMessageInputSchema>;

export const recordStatusInputSchema = z.object({
  phoneNumberId: z.string().min(1).max(PHONE_NUMBER_ID_MAX_CHARS),
  wamid: z.string().min(1).max(WAMID_MAX_CHARS),
  status: z.enum(WHATSAPP_STATUS_KINDS),
  // Meta's own status word; only keys the stream of an unrecognised status, never stored in the event.
  rawStatus: z.string().max(RAW_STATUS_MAX_CHARS).nullable(),
  timestampIso: z.string().min(1),
  recipient: z.string().min(1).max(E164_MAX_CHARS).nullable(),
  recipientUserId: z.string().min(1).max(WHATSAPP_BSUID_MAX_CHARS).nullable().default(null),
  errorCode: z.number().int().nullable(),
  // The `biz_opaque_callback_data` of the sent message; the delivery attempt id of a message sent as a delivery channel.
  callbackData: z.string().max(WHATSAPP_CALLBACK_DATA_MAX_CHARS).nullable().default(null),
});
export type RecordStatusInput = z.infer<typeof recordStatusInputSchema>;

// Event payloads: sender and recipient numbers, message text and button payloads are
// PII and stored as tenant-key ciphertext (see pii.ts).
export const messageReceivedPayloadSchema = z.object({
  phoneNumberId: receiveMessageInputSchema.shape.phoneNumberId,
  wamid: receiveMessageInputSchema.shape.wamid,
  from: z.string().min(1).max(piiCiphertextMaxLengthFor(E164_MAX_CHARS)).nullable(),
  fromUserId: z
    .string()
    .min(1)
    .max(piiCiphertextMaxLengthFor(WHATSAPP_BSUID_MAX_CHARS))
    .nullable()
    .default(null),
  sharedPhone: z
    .string()
    .min(1)
    .max(piiCiphertextMaxLengthFor(E164_MAX_CHARS))
    .nullable()
    .default(null),
  timestampIso: z.string().min(1),
  messageType: receiveMessageInputSchema.shape.messageType,
  text: z.string().max(piiCiphertextMaxLengthFor(WHATSAPP_TEXT_MAX_CHARS)).nullable(),
  buttonPayload: z
    .string()
    .max(piiCiphertextMaxLengthFor(WHATSAPP_BUTTON_PAYLOAD_MAX_CHARS))
    .nullable(),
  contextWamid: receiveMessageInputSchema.shape.contextWamid,
  mediaId: receiveMessageInputSchema.shape.mediaId,
  mimeType: receiveMessageInputSchema.shape.mimeType,
});
// Events stored before a field existed lack it, and no upcaster fills it in.
type AddedLater<TPayload, TKey extends keyof TPayload> = Omit<TPayload, TKey> &
  Partial<Pick<TPayload, TKey>>;

export type MessageReceivedPayload = AddedLater<
  z.infer<typeof messageReceivedPayloadSchema>,
  "fromUserId" | "sharedPhone"
>;

export const statusUpdatedPayloadSchema = z.object({
  phoneNumberId: recordStatusInputSchema.shape.phoneNumberId,
  wamid: recordStatusInputSchema.shape.wamid,
  status: recordStatusInputSchema.shape.status,
  timestampIso: z.string().min(1),
  recipient: z.string().min(1).max(piiCiphertextMaxLengthFor(E164_MAX_CHARS)).nullable(),
  recipientUserId: z
    .string()
    .min(1)
    .max(piiCiphertextMaxLengthFor(WHATSAPP_BSUID_MAX_CHARS))
    .nullable()
    .default(null),
  errorCode: recordStatusInputSchema.shape.errorCode,
});
export type StatusUpdatedPayload = AddedLater<
  z.infer<typeof statusUpdatedPayloadSchema>,
  "recipientUserId"
>;

export const throttledPayloadSchema = z.object({
  phoneNumberId: receiveMessageInputSchema.shape.phoneNumberId,
  wamid: receiveMessageInputSchema.shape.wamid,
  from: z.string().min(1).max(piiCiphertextMaxLengthFor(E164_MAX_CHARS)).nullable(),
  fromUserId: z
    .string()
    .min(1)
    .max(piiCiphertextMaxLengthFor(WHATSAPP_BSUID_MAX_CHARS))
    .nullable()
    .default(null),
  timestampIso: z.string().min(1),
  retryAfterSeconds: z.number().int().min(0),
});
export type ThrottledPayload = AddedLater<z.infer<typeof throttledPayloadSchema>, "fromUserId">;
