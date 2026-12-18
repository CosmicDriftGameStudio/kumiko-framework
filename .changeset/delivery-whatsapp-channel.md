---
"@cosmicdrift/kumiko-bundled-features": patch
---

WhatsApp sends approved Meta templates as a channel of the delivery system, and Meta's delivery status lands on the attempt.

<!-- kumiko-changes
feature: channel-whatsapp
type: improvement
title: WhatsApp templates as a delivery channel with status on the attempt
detail: `createChannelWhatsappFeature({ delivery: { phoneNumberId, resolvePhone? } })` registers the queued `whatsapp` channel; `phoneNumberId` is one number or a function `(db, { tenantId }) => Promise<string | null>` for a number per tenant (null: `missing_credentials`). A notification without `templates.whatsapp` output is skipped as `channel_not_allowed`; Meta throttle codes (4, 80007, 130429, 131056), HTTP 429 and 5xx make the job try again. A notification sends an approved Meta template with `templates.whatsapp` returning `{ template: { name, language, parameters?, quickReplyPayloads? } }`; a route address is the phone number, a person's number comes from `resolvePhone(db, { tenantId, userId })` (none: `no_address`). Hold, opt-out and the catalog apply as for mail and push. `sendTemplate` takes `callbackData` (sent as `biz_opaque_callback_data`), and the status webhook reads it back: `delivered` and `read` confirm the attempt, `failed` marks it undeliverable without blocking the number, `sent` changes nothing. `delivery:write:record-mail-feedback` also accepts WhatsApp attempts and takes an optional `expectTenantId`; the WhatsApp status route always passes its tenant. `recordStatusInputSchema` gains an optional `callbackData`; stored events are unchanged. A catalog notification that allows `whatsapp` needs `templates.whatsapp` (boot rule `channel-whatsapp/catalog-whatsapp-needs-template`).
migration: Nothing to change without the `delivery` option; WhatsApp stays a two-way channel. With it, mount `delivery` and add `templates.whatsapp` to every catalog notification that allows `whatsapp`.
-->
