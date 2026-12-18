---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Notification settings and the native device screens hold up under errors and fast clicks: a failing permission check no longer hides the open test question, an optimistic choice never shows a value below a locked team default, a cell stays locked while a saved choice is taken back, the native bell symbols have fallback glyphs, and the device texts say "notification" instead of "alarm" in apps without alarms. A user without a push role now releases the phone from the account that used it before, so it stops receiving that account's notifications. The "too late" test result says that nothing was sent, the French texts use the formal address, and all languages call the tenant level "administration".

<!-- kumiko-changes
feature: channel-push
type: fix
title: Release a device token for users without a push role and fix native notification texts
detail: New write handler channel-push:write:release-device-token removes the token from other owners without registering a device for the caller; NativePushRegistration calls it when the user has no push role. types exports withOptimisticMode, used by the native and web settings. useNotificationPreferenceSave also returns takingBack. i18n keys kumiko.native.notifications.device.{alarm,notice}.unconfirmedHint, device.{alarm,notice}.lastTest and testTitle.{alarm,notice} replace device.unconfirmedHint and testTitle; declined.too_late and testRow.last.too_late changed their meaning to "not sent".
migration: Custom translations of kumiko.native.notifications.device.unconfirmedHint and kumiko.native.notifications.testTitle move to the alarm and notice variants.
-->
