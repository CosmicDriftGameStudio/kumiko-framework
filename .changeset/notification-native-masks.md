---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native masks for notification settings, the test alarm and signed-in devices.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native notification settings, test alarm and device list
detail: `createNotificationScreens({ appName, extraGroups, hasAlarms, onRequestHelp, lockScreenNote })` from `@cosmicdrift/kumiko-renderer/native` gives the two custom screens `notification-settings` and `my-devices`; `NotificationHomeNotice` warns on the home screen (hand it to `KumikoNativeRoot` as `homeNotice`: a props-free component at the very top of the start page of every kind) when the person refused notifications on this device and asks an open test question; `useNotificationsHint` is the hint of the account entry. The masks and `formatRelativeTime` no longer need `Intl.ListFormat`, `Intl.RelativeTimeFormat` or `Intl.PluralRules`, which Hermes lacks. A toast with an action now shows the action on iOS too. `hasAlarms` makes the texts speak of alarms instead of notifications; an app replaces single texts through its own translations of the same keys (`kumiko.native.notifications.*`).
-->
