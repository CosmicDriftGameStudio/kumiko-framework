---
status: reference
verified: 2026-11-16
evidence: "kumiko-framework#4239; packages/bundled-features/src/channel-whatsapp; packages/bundled-features/src/channel-whatsapp/__tests__/whatsapp.integration.test.ts"
---

# WhatsApp (Meta Cloud API): inbound and outbound

Your app receives WhatsApp messages as events and answers them. Each tenant uses its own Meta app.

```ts illustration source="samples/recipes/whatsapp-channel/src/feature.ts#whatsapp-setup" {3-5}
// An app passes no options; the test passes a stand-in for Meta as `transport`.
export const createWhatsappSetup = (options: ChannelWhatsappOptions = {}) => ({
  feature: createChannelWhatsappFeature(options),
  extraRoutes: createWhatsappWebhookRoutes(),
  client: createWhatsappClient(options),
});
```

Mount `feature`, pass `extraRoutes` to your server and call `client` from your own handlers.

## Connect Meta

The tenant stores three secrets: `channel-whatsapp:secret:access-token`, `channel-whatsapp:secret:app-secret` and `channel-whatsapp:secret:verify-token`. In the Meta app, point the webhook to `https://<host>/api/channel-whatsapp/webhook/<tenantId>`.

## Send a message

Inside your own handler: `tenantId` is the tenant of the signed-in user, `secrets` its secret store and `phoneNumberId` the sender number from Meta.

```ts illustration {2}
const client = createWhatsappClient({});
const sent = await client.sendText(
  { tenantId, secrets },
  { phoneNumberId, to: "+491701234567", text: "Hello" },
);
```

Outside the 24-hour window Meta rejects free text. Use a template then.

## Receive messages

Each message becomes the event `channel-whatsapp:event:message-received`. Your own job reacts to it. Sender, text and similar data are stored encrypted.

## Send notifications through WhatsApp

With the option `delivery`, `ctx.notify` also reaches WhatsApp, for notifications that declare `templates.whatsapp` with a template Meta approved:

```ts illustration {2}
const whatsapp = createChannelWhatsappFeature({
  delivery: { phoneNumberId: "109876543210", resolvePhone: (db, { userId }) => phoneOf(db, userId) },
});
```

Meta does not protect against sending twice: if the answer is lost, a template can arrive twice.

## Details

<a id="setup"></a>

<details>
<summary>Setup: imports, requirements, secrets and webhook path</summary>

`channel-whatsapp` is a two-way WhatsApp Business channel: inbound messages arrive as events, and sending is a client you call from your own code. With the option `delivery` it is also a channel of `delivery` (see "Send notifications through WhatsApp"); without it `ctx.notify` does not reach it. Everything is tenant-scoped, so each tenant uses its own Meta app.

All three imports come from `@cosmicdrift/kumiko-bundled-features/channel-whatsapp`. Mount `feature`, pass `extraRoutes` to your server and call `client` from your own handlers. The [WhatsApp sample](../../samples/recipes/whatsapp-channel/) does this and answers a message.

The feature requires `secrets` and `tenant-lifecycle`. The tenant stores three secrets: `channel-whatsapp:secret:access-token` (system-user token, sends messages and loads media), `channel-whatsapp:secret:app-secret` (signs the webhooks) and `channel-whatsapp:secret:verify-token` (answers the subscription handshake).

In the Meta app, subscribe the webhook to `https://<host>/api/channel-whatsapp/webhook/<tenantId>` (`createWhatsappWebhookRoutes({ path })` overrides the path, which must contain `:tenantId`).

</details>

<a id="as-a-delivery-channel"></a>

<details>
<summary>Delivery channel: templates, retries and status reports</summary>

With `delivery` set, the feature requires `delivery` and registers the queued channel `whatsapp`. A notification sends an approved Meta template by declaring `templates.whatsapp`, which returns `{ template: { name, language, parameters?, quickReplyPayloads? } }`; a catalog entry that allows `whatsapp` must have it, otherwise boot fails. `phoneNumberId` is one number, or a function `(db, { tenantId }) => Promise<string | null>` when each tenant has its own Meta app and number (null: the send fails as `missing_credentials`). A notification without `templates.whatsapp` output is skipped as `channel_not_allowed`, so apps with `resolvePhone` do not fill the log with errors for messages that were never meant for WhatsApp. A `route` address is the phone number; for a person with an account `resolvePhone` returns the number (no number: skipped as `no_address`). Hold, opt-out and the catalog apply as for mail and push. The attempt id travels as `biz_opaque_callback_data`, so Meta's status webhook reports back on the attempt: `delivered` and `read` confirm it, `failed` marks it undeliverable (the number is not blocked), `sent` changes nothing. A timeout, an unreachable Meta or a 5xx answer makes the job try again with the same attempt id. HTTP 429 or a Meta throttle code (4, 80007, 130429, 131056, which Meta mostly sends with HTTP 400) defers the send by 5 minutes without using up a retry; the attempt stays `queued`, and a notification whose `timeToLiveMinutes` runs out meanwhile ends as `expired`. A send that cannot wait (no job runner) fails instead. Other rejections end the attempt as failed. Meta has no protection against sending twice: if Meta accepts a message and the answer is lost, the template can arrive twice.

</details>

<a id="inbound"></a>

<a id="consumers"></a>

<details>
<summary>Inbound: signature check, duplicates, media and personal data</summary>

- `GET` answers `hub.challenge` as `text/plain` when `hub.verify_token` matches.
- `POST` checks `X-Hub-Signature-256` (HMAC-SHA256 over the raw body). A malformed tenant id, an unknown tenant, a missing secret and a wrong signature all give the same 401.
- Each message becomes `channel-whatsapp:event:message-received`, each status `status-updated`. Unknown types become `other`; unknown fields are ignored.
- The aggregate id is derived from tenant and wamid. A redelivered message is stored once and answered 200. If a dispatch fails the route answers 500, so Meta redelivers; the dedupe makes that safe.
- No media is fetched in the request path. The event carries the media id and mime type; load the bytes later with `fetchMedia`.

Sender number and user id, shared phone, text, button payload and status recipient are PII. They are encrypted before the event is appended, each event stream under its own key, so erasing that key makes them unreadable. Read them with `readWhatsappMessagePii(tenantId, payload)`.

A worker-run job triggered by `message-received` attaches the business process (answering, ticket creation). Which lane runs it is the consuming app's choice; the feature only emits the events.

</details>

<a id="sender-limit"></a>

<details>
<summary>Sender limit per tenant</summary>

Each sender gets a limit per tenant (default 30 per hour and 200 per day, `senderRateLimits`). A message over the limit is stored as `throttled` and answered 200, so Meta does not retry. The check runs after the wamid dedupe, so a redelivery costs no budget; statuses do not count. The handler also declares a large per-tenant flood limit (`rateLimit`); the factory refuses to disable it while a sender limit is set.

</details>

<a id="outbound"></a>

<details>
<summary>All send functions, templates, buttons and media download</summary>

```ts illustration
const client = createWhatsappClient({});
const sent = await client.sendText(
  { tenantId, secrets },
  { phoneNumberId, to: "+491701234567", text: "Hello" },
);
// { ok: true, wamid } or { ok: false, code: "missing_credentials" | "invalid_recipient" | "rejected" | ... }
```

`sendText`, `sendTemplate`, `sendButtons` (payload freely chosen, returned in the button reply; optional `headerImageLink`, an https URL of a JPEG or PNG shown above the text), `sendMedia` (image by link) and `requestContactInfo` all take the sending `phoneNumberId` and a recipient: `to` (phone) or `toUserId` (business-scoped user id), never both. Outside the 24-hour window Meta rejects free text with code 131047 (`WHATSAPP_OUTSIDE_WINDOW_ERROR_CODE`); use a template then. `sendTemplate` also takes `quickReplyPayloads` (1 to 10 payloads, one per quick-reply button of the template, which must be the template's first buttons since payload i goes to button index i; a tap returns the payload as `buttonPayload`) and `headerImageLink` (https URL for an image header). Tokens never appear in results, errors or logs.

`fetchMedia(ctx, mediaId)` asks the Graph API for the URL and mime type, then downloads the bytes. The URL from the Graph answer is checked against `allowedHosts` (default `graph.facebook.com` and `lookaside.fbsbx.com`) and https before the bearer token is sent.

</details>

<a id="senders-without-a-phone-number"></a>

<details>
<summary>Senders without a phone number</summary>

A WhatsApp user with a username may hide the phone number. Meta then sends only a business-scoped user id (BSUID, for example `US.13491208655302741918`), which also arrives for senders whose number is visible. The event carries `from` (phone, nullable) and `fromUserId` (nullable); at least one is set, and `readWhatsappMessagePii` returns both. The per-sender limit counts by phone when present, else by user id.

To answer such a sender, pass `toUserId` instead of `to` to any send. `requestContactInfo(ctx, { phoneNumberId, toUserId, text })` asks them to share their number; the answer is a `contact_shared` message whose `sharedPhone` is the number. A contact card the sender forwards from their address book is a plain `other` message and never sets `sharedPhone`. Statuses of messages sent to a user id carry `recipientUserId` and a null `recipient`. Events stored before this change still read: the new fields default to null.

</details>

<a id="testing"></a>

<details>
<summary>Testing against a fake Meta</summary>

`createInMemoryMeta()` is a Meta stand-in for tests: pass its `transport` as the `transport` option, feed signed webhooks with `deliverMetaWebhook` and `requestMetaVerification` over the real HTTP stack, read every send from `meta.sent` and serve media with `meta.seedMedia`. Import it from `@cosmicdrift/kumiko-bundled-features/channel-whatsapp/testing`, not from the main entry point. The production path has no test code; the transport is an app option. See `packages/bundled-features/src/channel-whatsapp/__tests__/whatsapp.integration.test.ts` for a complete stack.

</details>
