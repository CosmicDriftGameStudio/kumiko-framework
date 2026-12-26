import {
  bootRuleError,
  defineFeature,
  type FeatureDefinition,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { DELIVERY_CHANNEL_EXTENSION } from "../delivery/index.ts";
import { CHANNEL_WHATSAPP_BOOT_RULES } from "./boot-rules.ts";
import { CHANNEL_WHATSAPP_FEATURE, WHATSAPP_CHANNEL_NAME } from "./constants.ts";
import { createWhatsappDeliveryChannel } from "./delivery-channel.ts";
import {
  messageReceivedPayloadSchema,
  statusUpdatedPayloadSchema,
  throttledPayloadSchema,
  WHATSAPP_MESSAGE_RECEIVED_COMPATIBLE_FINGERPRINTS,
  WHATSAPP_MESSAGE_RECEIVED_EVENT_SHORT,
  WHATSAPP_STATUS_UPDATED_COMPATIBLE_FINGERPRINTS,
  WHATSAPP_STATUS_UPDATED_EVENT_SHORT,
  WHATSAPP_THROTTLED_COMPATIBLE_FINGERPRINTS,
  WHATSAPP_THROTTLED_EVENT_SHORT,
} from "./events.ts";
import { buildWhatsappClient } from "./graph-client.ts";
import { createReceiveMessageHandler, createRecordStatusHandler } from "./inbound-handlers.ts";
import { type ChannelWhatsappOptions, resolveWhatsappOptions } from "./options.ts";
import { registerWhatsappRetention } from "./retention.ts";

const MAX_SECRET_CHARS = 512;
const secretValueSchema = z.string().min(1).max(MAX_SECRET_CHARS);

export function createChannelWhatsappFeature(
  options: ChannelWhatsappOptions = {},
): FeatureDefinition {
  const resolved = resolveWhatsappOptions(options);
  return defineFeature(CHANNEL_WHATSAPP_FEATURE, (r) => {
    r.describe(
      "WhatsApp Business (Meta Cloud API) as a two-way channel; with the option `delivery` also the `whatsapp` channel of the delivery system. Inbound: mount `createWhatsappWebhookRoutes()` via `extraRoutes` (default path `/api/channel-whatsapp/webhook/:tenantId`, the tenant id is part of the URL because the secrets are tenant-scoped); GET answers Meta's `hub.challenge` handshake, POST checks `X-Hub-Signature-256` over the raw body and normalizes each message and status. Events: `channel-whatsapp:event:message-received` (sender phone `from` and business-scoped user id `fromUserId`, either may be null but never both, wamid, type text|audio|image|interactive_button|contact_shared|other, `sharedPhone` of a contact shared through `requestContactInfo`, text, button payload, `contextWamid`, media id and mime type, `phoneNumberId`), `status-updated` (sent|delivered|read|failed|other) and `throttled` (sender over the per-number limit). Sender number and user id, shared phone, text, button payload and status recipient (phone and user id) are PII, stored as ciphertext under a record key per stream; with `eventRetentionDays` set the maintenance job `whatsapp-event-retention` erases those keys after that many days (no job without it), and tenant destroy erases all of them, so a consuming job reads them with `readWhatsappMessagePii` (and `readWhatsappStatusPii`, `readWhatsappThrottledPii`) and copies what it keeps into its own entities. A redelivered wamid is stored once and answered 200; a failed dispatch answers 500 so Meta redelivers. Outbound: `createWhatsappClient(opts)` gives `sendText`, `sendTemplate`, `sendButtons`, `sendMedia` and `requestContactInfo` (each takes the sending `phoneNumberId` and either `to` (phone) or `toUserId` (business-scoped user id of a sender who hides the number), and answers `{ ok: true, wamid }` or a typed failure) and `fetchMedia` (media id to bytes and mime type; the URL from the Graph answer is checked against `allowedHosts` before the token is sent). Tenant secrets `channel-whatsapp:secret:access-token`, `app-secret` and `verify-token`. App options of `createChannelWhatsappFeature(opts)`: `apiBaseUrl`, `apiVersion` (default v21.0), `allowedHosts` (default graph.facebook.com and lookaside.fbsbx.com), `requireHttps` (default true; boot fails on a mismatch), `timeoutMs`, `mediaMaxBytes`, `transport` (in-memory Meta for tests), `senderRateLimits` (default 30 per hour and 200 per day per sender and tenant) and `rateLimit` (flood guard of the inbound handlers; cannot be disabled while a sender limit is set). Requires `secrets` and `tenant-lifecycle`. Option `delivery: { phoneNumberId, resolvePhone? }` (`phoneNumberId` is one number or `(db, { tenantId }) => Promise<string | null>` for a number per tenant, null: `missing_credentials`) registers the `whatsapp` delivery channel (queued) and then also requires `delivery`: a notification sends an approved Meta template with `templates.whatsapp` returning `{ template: { name, language, parameters?, quickReplyPayloads? } }` (boot-checked when its catalog entry allows `whatsapp`); a route address is the phone number, a person's number comes from `resolvePhone(db, { tenantId, userId })` (none: `no_address`); a notification without `templates.whatsapp` data is skipped as `channel_not_allowed`. The attempt id travels as `biz_opaque_callback_data`, so Meta's `delivered` and `read` confirm the attempt and `failed` marks it undeliverable (the number is not blocked); `sent` changes nothing. Without the option nothing of this runs. A worker-run job triggered by `message-received` attaches the business process.",
    );
    r.uiHints({
      displayLabel: "WhatsApp Channel",
      category: "notifications",
      recommended: false,
    });
    r.requires({ features: ["secrets", "tenant-lifecycle"] });
    if (resolved.delivery !== undefined) {
      r.requires({ features: ["delivery"] });
      const channel = createWhatsappDeliveryChannel({
        client: buildWhatsappClient(resolved),
        phoneNumberId: resolved.delivery.phoneNumberId,
        ...(resolved.delivery.resolvePhone !== undefined && {
          resolvePhone: resolved.delivery.resolvePhone,
        }),
      });
      r.bootCheck(({ features }) => {
        for (const feature of features) {
          for (const [name, notification] of Object.entries(feature.notifications ?? {})) {
            const { catalog, templates } = notification;
            if (catalog === undefined || !Object.hasOwn(catalog.channels, WHATSAPP_CHANNEL_NAME)) {
              continue;
            }
            if (templates?.[WHATSAPP_CHANNEL_NAME] !== undefined) continue;
            const type = qn(feature.name, QnTypes.notify, name);
            throw bootRuleError(CHANNEL_WHATSAPP_BOOT_RULES.catalogWhatsappNeedsTemplate, {
              message: `[channel-whatsapp] notification "${type}" allows the whatsapp channel in its catalog entry but has no templates.whatsapp; Meta only accepts an approved template outside the 24h window. Add templates.whatsapp returning { template: { name, language, parameters? } }, or remove whatsapp from the channels.`,
            });
          }
        }
      });
      r.translations({ keys: { "delivery.channel.whatsapp": { en: "WhatsApp" } } });
      r.applyExtension({
        name: DELIVERY_CHANNEL_EXTENSION,
        entity: WHATSAPP_CHANNEL_NAME,
        mode: channel.mode,
        resolve: channel.resolve,
        send: channel.send,
      });
    }

    r.secret({
      name: "accessToken",
      label: { en: "WhatsApp access token" },
      hint: {
        en: "System-user access token of the Meta app. Used to send messages and to download media.",
      },
      redact: () => "••••••••",
      scope: "tenant",
      valueSchema: secretValueSchema,
    });
    r.secret({
      name: "appSecret",
      label: { en: "WhatsApp app key" },
      hint: {
        en: 'Key of the Meta app, called "App secret" there. Verifies the signature of every incoming webhook.',
      },
      redact: () => "••••••••",
      scope: "tenant",
      valueSchema: secretValueSchema,
    });
    r.secret({
      name: "verifyToken",
      label: { en: "WhatsApp verify token" },
      hint: {
        en: "Any string you also enter in the Meta webhook settings; answers Meta's subscription handshake.",
      },
      redact: () => "••••••••",
      scope: "tenant",
      valueSchema: secretValueSchema,
    });

    r.defineEvent(WHATSAPP_MESSAGE_RECEIVED_EVENT_SHORT, messageReceivedPayloadSchema, {
      piiFields: "none",
      compatibleFingerprints: WHATSAPP_MESSAGE_RECEIVED_COMPATIBLE_FINGERPRINTS,
    });
    r.defineEvent(WHATSAPP_STATUS_UPDATED_EVENT_SHORT, statusUpdatedPayloadSchema, {
      piiFields: "none",
      compatibleFingerprints: WHATSAPP_STATUS_UPDATED_COMPATIBLE_FINGERPRINTS,
    });
    r.defineEvent(WHATSAPP_THROTTLED_EVENT_SHORT, throttledPayloadSchema, {
      piiFields: "none",
      compatibleFingerprints: WHATSAPP_THROTTLED_COMPATIBLE_FINGERPRINTS,
    });

    r.writeHandler(createReceiveMessageHandler(resolved));
    r.writeHandler(createRecordStatusHandler(resolved));

    registerWhatsappRetention(r, resolved.eventRetentionDays);
  });
}
