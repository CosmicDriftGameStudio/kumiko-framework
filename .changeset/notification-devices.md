---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A person sees the devices they are signed in on, whether notifications are on there, can ring a test alarm and sign any of them out.

<!-- kumiko-changes
feature: channel-push
type: improvement
title: Device list, test alarm and sign-out per device
detail: `channel-push:query:my-devices` lists the live sessions of the signed-in person in all their memberships with device name, last activity, the notification state (`on`, `off_on_device`, `unknown`, `not_available`) and the last test alarm; a phone signed in to two tenants is one row. `send-test` rings the own devices, `answer-test` records what the person heard. `sign-out-device` and `sign-out-other-devices` end the sessions in every membership. `register-device` takes `permission` and `deviceName`; with `denied` no token is stored. A catalog push reaches the person's devices in all their memberships and names the tenant when it differs from the device's own. `@cosmicdrift/kumiko-bundled-features/channel-push/web` exports `channelPushClient` and `DeviceSummary`.
migration: Apps that store devices add a migration for `read_push_devices` (`kumiko-schema generate`): new nullable columns, `token` and `token_hash` become nullable, two new indexes. The former indexes on (tenant_id, token_hash) and (tenant_id, user_id) stay and can be dropped by hand. Installed app versions that send only platform and token keep working.
-->

<!-- kumiko-changes
feature: channel-in-app
type: improvement
title: One inbox for every membership
detail: `createChannelInAppFeature({ acrossMemberships: true })` makes inbox, unread count, mark one and mark all span all active memberships of the person; each row names its tenant, and the bell in the web shell offers to switch to that tenant before opening the record. Off by default.
migration: None. With the option the feature requires `tenant`.
-->
