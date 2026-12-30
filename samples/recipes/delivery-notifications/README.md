# Sample: Delivery Notifications

Shows how a feature sends notifications to multiple channels (InApp + Email + Push) without knowing the channel internals, and how the mail text lives in the template store where a tenant can override it.

## What you learn here

**Declarative notifications:** `r.notification()` declares the mail variables, the default mail text, the subject and the short inApp/push texts in one place.

**Mail text is stored data:** The boot seed (`seedNotificationTemplates`) writes the declared `template` and `meta` into the template store as system templates. The email channel renders them with `renderer-mail-html`. A notification routed to email without `template` and `meta` fails its delivery.

**Tenant override:** Only a SystemAdmin edits templates unless the app unlocks them. The app lists the mail in `createTemplateResolverFeature({ tenantEditable: [{ kind: "mail", slug, access: { roles: ["TenantAdmin"] } }] })`; then a tenant admin overrides the text through the template-resolver handlers (`upsertTenant`, then `publish`) and every other template is refused with 403. The next mail for that tenant uses the override; the system text stays for everyone else.

**Sending:** The write handler calls `ctx.notify(type, { to, data })`. The `data` keys are the template variables; sending fails loudly when a required variable is missing.

**Recipients:** `to` takes a user id, a list of user ids or `{ tenant }` for every member of the caller's own tenant. `{ tenant, roles: ["Maintenance"] }` narrows that to members holding at least one of the roles; an empty `roles` array throws instead of sending to nobody. Roles work only with the standard `TenantQueries.resolveUserIds` query; with a custom `tenantUserIdsQuery` they throw instead of reaching everyone.

**Swappable transports:** Email uses `InMemoryTransport` in tests; in a production setup it would be SMTP. Same interface, different implementation.

## Feature composition

The test loads these features together:

```
config            → tenant/system config
tenant            → memberships (delivery needs tenant:query:resolve-user-ids)
template-resolver → template store, override handlers
renderer-foundation + renderer-mail-html → renders kind "mail"
delivery          → core: ctx.notify, DeliveryLog, Preferences, extension points
channel-inApp / channel-email / channel-push
support           → our business logic (tickets + the notification declaration)
```

The `support` feature `r.requires({ features: ["delivery"] })`: channels are features that attach to delivery, but `support` doesn't need to know them.

## Flow

1. The boot seed stores the `ticket-assigned` mail template
2. Admin calls `support:write:ticket:create` over HTTP
3. The handler inserts the ticket and calls `ctx.notify` for the assignee (no assignee, no notification)
4. For each registered channel:
   - InApp: `templates.inApp(data)`, DB insert + SSE push
   - Email: stored template rendered with `data` as variables, then transport
   - Push: `templates.push(data)`, transport
5. DeliveryLog entry per channel

## Tests

- **E2E happy path:** Ticket with assignee → InApp + Email + Push + 3 DeliveryLog entries
- **Tenant override:** a published tenant template replaces the system mail text
- **Recipient language (`language.integration.test.ts`):** `templates.inApp(data, { t })` renders once per recipient, so a German account reads a German title and an English account an English one.
- **Skip:** Ticket without assignee → no notifications
- **Access control:** Non-Admin/Support can't create tickets
- **Push devices (`push-devices.integration.test.ts`):** `createChannelPushFeature({ transport })` without `resolveToken` keeps one device per session. The signed-in app registers its token over HTTP (`channel-push:write:register-device`), a ticket push reaches it, and after logout nothing is sent. Needs `sessions`.
- **Direct transport:** to send straight to Apple and Google, pass `createPlatformPushTransport({ ios: createApnsPushTransport({ teamId, keyId, privateKey, topic }), android: createFcmPushTransport({ projectId, clientEmail, privateKey }) })` from `@cosmicdrift/kumiko-bundled-features/channel-push` as `transport`. It routes each message by the platform of the stored device (`message.platform`) to APNs or FCM, with no Expo in between. It works in the device mode only: with `resolveToken` the message has no platform and is refused. A token rejected as `BadDeviceToken`, `DeviceTokenNotForTopic` or `INVALID_ARGUMENT` counts as a permanent failure, and the device is kept.
- **Expo transport:** for an Expo app that sends through Expo's push service instead, pass `createExpoPushTransport({ onDeviceNotRegistered })` from `@cosmicdrift/kumiko-bundled-features/channel-push` as `transport`. It checks receipts after 60 s and calls `onDeviceNotRegistered(tokenHash)` for a token Expo reports as gone; match it with `pushTokenHashOf(token)` (the `tokenHash` field of `push-device`). A gone or otherwise permanently refused send counts as `failed` and is not retried. A project with Expo's enhanced push security needs `accessToken` (the Expo access token) on `createExpoPushTransport`, else Expo answers every send with 401.
- **Catalog entry:** `catalog` on a notification states its kind, category, allowed channels and how long it may wait (`sound: true` on an `alarm` makes its push ring). `ticket-assigned` is a `notice` (the in-app entry always stays, email and push are on by default and can be switched off, also per category as `category:tickets`); `access-revoked` is a `security` message that no preference or unsubscribe stops. A channel missing from the entry is skipped as `channel_not_allowed`, and a queued message that is too old, or whose recipient was deleted, left the tenant or opted out meanwhile, is dropped at send time. With a catalog entry that allows `push`, `templates.push` is required (boot-checked) and only its title, text and `data.target` reach Apple and Google, never the rest of `data`; the entry's time to live becomes the push expiry, so an outdated alarm is not delivered hours later. Attempt log rows of `security` messages are kept for 3 years, all others for `attemptLogRetentionDays` (default 90).
- **Withdrawing (`withdraw.integration.test.ts`):** `ctx.notify(type, { to, subjectKey, data })` names the occasion of a message. When the occasion falls away, a handler calls `ctx.dispatch.writeAs(createSystemUser(tenantId), DeliveryHandlers.withdraw, { subjectKey })` (see `escalation.ts`): a mail that still waits is not sent and the log shows "Withdrawn", the in-app message counts as read and carries `resolvedAt`, and the next push with the same `subjectKey` replaces the old one on the lock screen. The command is for the system role only, so the handler needs `systemScope: true` and its feature needs `r.systemScope()`; such a feature has no `ctx.db`, so keep it apart from the feature that stores your data. A key is 1 to 200 characters and must not hold personal data.
- **Collected mail (`collected-mail.integration.test.ts`, `deadlines.ts`):** a person who gets many notices of one kind can choose "Together in one email" for it, next to "Immediately", "Only if unread" and "Never" (`delivery:write:set-preference` with `mode: "collected"`, channel `email`). Their notices of that kind then wait, and one mail per person and administration goes out at fixed times, 9:00 and 15:00 in the time zone of the administration by default. An app changes the hours with the delivery option `collectedMailHours`, for example `createDeliveryFeature({ collectedMailHours: [8, 12, 16] })`. It fits notices that are many and not urgent, so the type needs a time to live of at least the largest gap between two collection times plus 2 hours (20 hours with the default 9:00 and 15:00, 26 hours with a single time), and a second channel next to email, since a type that only mails is refused; `security` and `alarm` types are never collected. Urgent messages are not held back: `ctx.notify(type, { priority: "critical", ... })` sends at once and alone. The test shows all three claims: the critical notice is mailed immediately, the two normal ones come in exactly one mail after the next collection time, and the attempt log shows each of them as skipped with the reason `collected_into` and a link to that mail. What was read, withdrawn or expired by then is left out, and when nothing remains no mail is sent. A line takes its title and text from the type's own mail template and never from the in-app list: with `templates.email` what it returns (without a title the name of its kind stands, without a text none); with `template`/`localizedTemplate` the title only when `variables` declares `title` (then `data.title`) and the text only when it declares `body` (then `data.body`). Only a type without any mail template of its own uses the in-app wording, then the call. Each line of the mail can link to its case: put the target in `data.url`, or give the delivery feature the option `notificationLinkFor(target, { tenantId })` to build the link from the `data.target` of the notice. The job `delivery:job:collected-mail` runs per administration every 15 minutes (`*/15 * * * *`) and decides itself whether a collection time has passed; the test dispatches it against a manual clock.
- **Way from the mail into the app (`collected-mail.integration.test.ts`, every language in `packages/bundled-features/src/delivery/__tests__/delivery-language.integration.test.ts`):** the option `notificationLinkFor(target, { tenantId })` also serves single mails. A catalog mail to a person with an account gets the button "In der App öffnen" (in the person's language) below the text and above the reason in the footer; the plain text version carries the address on its own line. Without the option no single mail gets the button, not even with a `data.url`. The framework adds the administration to the address your function returns (query parameter `notificationTenant`), and the web session asks before it opens the page: if the address belongs to another administration of the person, a page names both and offers to switch or to stay, so nobody changes administration unnoticed; a `data.url` stays as the call gave it. A `data.url` of the call wins over the target, only an absolute https address counts, and a mail that already links that address gets no second button. `security` mails and mails to an address without an account (`route`) get no button, since that person has no login to open the page with. The button is built on the server from the call's own `data.url` and `data.target`; a `mailFooterNote` in the caller's data is dropped like the other footer keys.
- **What a mail concerns (`collected-mail.integration.test.ts`; proof page and bare addresses in `packages/bundled-features/src/delivery/__tests__/delivery-proof.integration.test.ts` and `delivery-recipients.integration.test.ts`):** a call that passes `data: { target: { screenId, entityId } }` leaves those two values on the attempt, also for a mail to an address without an account; text and `filter` of the target are never stored. The option `notificationSubjectFor(target, { tenantId, db })` returns a short name for the record ("Kredit Nordstraße 4") or `undefined`. "Deliveries" shows it as a quiet line "Betrifft: ..." in the column "Note" (on a phone in the recipient's line), and the proof page has its own field "Betrifft", linked through `notificationLinkFor` when the app has a page for it. The option is called at most once per target and page, with a database limited to the row's administration (a SystemAdmin's rows of other administrations get no line); an error only costs that line.
