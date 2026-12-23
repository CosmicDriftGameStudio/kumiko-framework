import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import {
  WHATSAPP_BSUID_PATTERN,
  WHATSAPP_BUTTON_PAYLOAD_MAX_CHARS,
  WHATSAPP_CALLBACK_DATA_MAX_CHARS,
  WHATSAPP_STATUS_KINDS,
  WHATSAPP_TEXT_MAX_CHARS,
  type WhatsappStatusKind,
} from "./constants.ts";
import {
  MIME_TYPE_MAX_CHARS,
  PHONE_NUMBER_ID_MAX_CHARS,
  RAW_STATUS_MAX_CHARS,
  type ReceiveMessageInput,
  type RecordStatusInput,
  WAMID_MAX_CHARS,
} from "./events.ts";

// Meta adds fields and message types without notice. Every nested object is `.catch(undefined)`,
// so one unexpected shape costs that detail and not the whole message.
const mediaSchema = z.object({ id: z.string().optional(), mime_type: z.string().optional() });
const sharedContactSchema = z.object({
  origin: z.string().optional().catch(undefined),
  phones: z
    .array(
      z
        .object({
          wa_id: z.string().optional().catch(undefined),
          phone: z.string().optional().catch(undefined),
        })
        .catch({}),
    )
    .optional()
    .catch(undefined),
});
const messageSchema = z.object({
  id: z.string().min(1),
  from: z.string().optional().catch(undefined),
  from_user_id: z.string().optional().catch(undefined),
  timestamp: z.string().optional(),
  type: z.string().optional(),
  text: z.object({ body: z.string() }).optional().catch(undefined),
  audio: mediaSchema.optional().catch(undefined),
  image: mediaSchema.optional().catch(undefined),
  interactive: z
    .object({
      button_reply: z
        .object({ id: z.string(), title: z.string().optional() })
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  button: z
    .object({ payload: z.string().optional(), text: z.string().optional() })
    .optional()
    .catch(undefined),
  contacts: z.array(sharedContactSchema.catch({})).optional().catch(undefined),
  context: z.object({ id: z.string().optional() }).optional().catch(undefined),
});
type MetaMessage = z.infer<typeof messageSchema>;

const statusSchema = z.object({
  id: z.string().min(1),
  status: z.string().optional(),
  timestamp: z.string().optional(),
  recipient_id: z.string().optional().catch(undefined),
  recipient_user_id: z.string().optional().catch(undefined),
  biz_opaque_callback_data: z.string().optional().catch(undefined),
  errors: z
    .array(z.object({ code: z.number().int().optional().catch(undefined) }))
    .optional()
    .catch(undefined),
});
type MetaStatus = z.infer<typeof statusSchema>;

const changeValueSchema = z.object({
  metadata: z.object({ phone_number_id: z.string().optional() }).optional().catch(undefined),
  messages: z.array(z.unknown()).optional().catch(undefined),
  statuses: z.array(z.unknown()).optional().catch(undefined),
});

const webhookSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(z.object({ value: changeValueSchema.optional().catch(undefined) }))
          .optional()
          .catch(undefined),
      }),
    )
    .optional()
    .catch(undefined),
});

export type NormalizedWebhook = {
  readonly messages: readonly ReceiveMessageInput[];
  readonly statuses: readonly RecordStatusInput[];
  // Entries that carried no usable id, sender or phone number id, or an id longer than the event
  // schema allows; nothing a redelivery could fix.
  readonly skipped: number;
};

// Temporal.Instant throws beyond 8.64e15 epoch milliseconds.
const MAX_EPOCH_SECONDS = 8.64e12;

const DIGITS_PATTERN = /^\d{5,20}$/;

function toE164(raw: string): string | null {
  const digits = raw.replace(/^\+/, "");
  return DIGITS_PATTERN.test(digits) ? `+${digits}` : null;
}

function optionalE164(raw: string | undefined): string | null {
  return raw === undefined ? null : toE164(raw);
}

function optionalBsuid(raw: string | undefined): string | null {
  return raw !== undefined && WHATSAPP_BSUID_PATTERN.test(raw) ? raw : null;
}

function toIso(unixSeconds: string | undefined, fallbackIso: string): string {
  const seconds = Number(unixSeconds);
  // NaN and Infinity fail these two bounds as well.
  return seconds > 0 && seconds <= MAX_EPOCH_SECONDS
    ? Temporal.Instant.fromEpochMilliseconds(Math.floor(seconds) * 1000).toString()
    : fallbackIso;
}

function clip(value: string, maxChars: number): string {
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

type MessageContent = Pick<
  ReceiveMessageInput,
  "messageType" | "text" | "buttonPayload" | "mediaId" | "mimeType" | "sharedPhone"
>;

const NO_CONTENT = {
  text: null,
  buttonPayload: null,
  mediaId: null,
  mimeType: null,
  sharedPhone: null,
};

function optionalClip(value: string | undefined, maxChars: number): string | null {
  return value === undefined ? null : clip(value, maxChars);
}

// A truncated id would point at another object, so an oversized one is dropped, not clipped.
function optionalWhole(value: string | undefined, maxChars: number): string | null {
  return value === undefined || value.length > maxChars ? null : value;
}

function buttonContent(title: string | undefined, payload: string): MessageContent {
  return {
    ...NO_CONTENT,
    messageType: "interactive_button",
    text: optionalClip(title, WHATSAPP_TEXT_MAX_CHARS),
    buttonPayload: clip(payload, WHATSAPP_BUTTON_PAYLOAD_MAX_CHARS),
  };
}

function buttonContentOf(message: MetaMessage): MessageContent | null {
  const reply = message.interactive?.button_reply;
  if (message.type === "interactive" && reply) return buttonContent(reply.title, reply.id);
  // Quick-reply buttons of a template arrive as type "button".
  if (message.type === "button" && message.button?.payload !== undefined) {
    return buttonContent(message.button.text, message.button.payload);
  }
  return null;
}

function mediaContentOf(message: MetaMessage): MessageContent | null {
  if (message.type !== "audio" && message.type !== "image") return null;
  const media = message.type === "audio" ? message.audio : message.image;
  if (!media) return null;
  return {
    ...NO_CONTENT,
    messageType: message.type,
    mediaId: optionalWhole(media.id, WAMID_MAX_CHARS),
    mimeType: optionalClip(media.mime_type, MIME_TYPE_MAX_CHARS),
  };
}

// `phone` is free-form text of the card (`wa_id` is not): a national number or a "(0)" trunk
// prefix would turn into someone else's number, so only an unambiguous international one counts.
function fromDisplayForm(phone: string | undefined): string | null {
  if (phone === undefined || phone.includes("(0)")) return null;
  const compact = phone.replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{4,14}$/.test(compact) ? optionalE164(compact) : null;
}

function sharedContactContentOf(message: MetaMessage): MessageContent | null {
  if (message.type !== "contacts") return null;
  // Only a card sent through the contact request button is the sender's own number; any other card is forwarded from an address book.
  const request = message.contacts?.find((contact) => contact.origin === "contact_request");
  const sharedPhone = (request?.phones ?? [])
    .map((entry) => optionalE164(entry.wa_id) ?? fromDisplayForm(entry.phone))
    .find((phone) => phone !== null);
  if (sharedPhone === undefined || sharedPhone === null) return null;
  return { ...NO_CONTENT, messageType: "contact_shared", sharedPhone };
}

function contentOf(message: MetaMessage): MessageContent {
  if (message.type === "text" && message.text) {
    return {
      ...NO_CONTENT,
      messageType: "text",
      text: clip(message.text.body, WHATSAPP_TEXT_MAX_CHARS),
    };
  }
  return (
    buttonContentOf(message) ??
    mediaContentOf(message) ??
    sharedContactContentOf(message) ?? { ...NO_CONTENT, messageType: "other" }
  );
}

function normalizeMessage(
  raw: unknown,
  phoneNumberId: string,
  nowIso: string,
): ReceiveMessageInput | null {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const message = parsed.data;
  if (message.id.length > WAMID_MAX_CHARS || phoneNumberId.length > PHONE_NUMBER_ID_MAX_CHARS) {
    return null;
  }
  const from = optionalE164(message.from);
  const fromUserId = optionalBsuid(message.from_user_id);
  if (from === null && fromUserId === null) return null;
  return {
    phoneNumberId,
    wamid: message.id,
    from,
    fromUserId,
    timestampIso: toIso(message.timestamp, nowIso),
    contextWamid: optionalWhole(message.context?.id, WAMID_MAX_CHARS),
    ...contentOf(message),
  };
}

function statusKindOf(raw: string | undefined): WhatsappStatusKind {
  return WHATSAPP_STATUS_KINDS.find((kind) => kind === raw) ?? "other";
}

function normalizeStatus(
  raw: unknown,
  phoneNumberId: string,
  nowIso: string,
): RecordStatusInput | null {
  const parsed = statusSchema.safeParse(raw);
  if (!parsed.success) return null;
  const status: MetaStatus = parsed.data;
  if (status.id.length > WAMID_MAX_CHARS || phoneNumberId.length > PHONE_NUMBER_ID_MAX_CHARS) {
    return null;
  }
  const recipient = optionalE164(status.recipient_id);
  const recipientUserId = optionalBsuid(status.recipient_user_id);
  if (recipient === null && recipientUserId === null) return null;
  return {
    phoneNumberId,
    wamid: status.id,
    status: statusKindOf(status.status),
    rawStatus: status.status === undefined ? null : clip(status.status, RAW_STATUS_MAX_CHARS),
    timestampIso: toIso(status.timestamp, nowIso),
    recipient,
    recipientUserId,
    errorCode: status.errors?.[0]?.code ?? null,
    callbackData: optionalWhole(status.biz_opaque_callback_data, WHATSAPP_CALLBACK_DATA_MAX_CHARS),
  };
}

export function normalizeWhatsappWebhook(body: unknown, nowIso: string): NormalizedWebhook {
  const parsed = webhookSchema.safeParse(body);
  const entries = parsed.success ? (parsed.data.entry ?? []) : [];
  const values = entries.flatMap((entry) => entry.changes ?? []).map((change) => change.value);

  // One result per raw item, null for those that are skipped.
  const normalizeEach = <T>(
    kind: "messages" | "statuses",
    normalize: (raw: unknown, phoneNumberId: string, nowIso: string) => T | null,
  ) =>
    values.flatMap((value) => {
      const phoneNumberId = value?.metadata?.phone_number_id;
      return (value?.[kind] ?? []).map((raw) =>
        phoneNumberId ? normalize(raw, phoneNumberId, nowIso) : null,
      );
    });
  const messages = normalizeEach("messages", normalizeMessage);
  const statuses = normalizeEach("statuses", normalizeStatus);

  return {
    messages: messages.filter((message) => message !== null),
    statuses: statuses.filter((status) => status !== null),
    skipped: [...messages, ...statuses].filter((item) => item === null).length,
  };
}
