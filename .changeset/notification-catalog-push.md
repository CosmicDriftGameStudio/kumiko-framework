---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A notification with a catalog entry sends a lean push (title, text, type and link only), rings only when the entry says so, expires with the entry, and its attempt log is kept by kind.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Push tone, expiry and lean data from the notification catalog
detail: `catalog.sound: true` (kind `alarm` only, otherwise boot fails) makes the push ring with time-sensitive priority; every other catalog message is silent. The entry's `timeToLiveMinutes` becomes the push expiry (`apns-expiration`, `android.ttl`, Expo `ttl`), so an outdated alarm is not delivered hours later. Apple, Google and Expo get only title, text, notification type and `data.target` (when it is a valid in-app target), never the rest of `data`, for devices and for `resolveToken`. `PushMessage` gains `sound` and `timeToLiveSeconds`; a notification without a catalog entry is sent exactly as before. A catalog notification that allows `push` must declare `templates.push` (boot rule `channel-push/catalog-push-needs-template`), because the general title could carry names or amounts onto the lock screen. The delivery attempt log keeps `security` messages (also under a former name) for 3 years (1095 days) or `attemptLogRetentionDays` if that is longer; all others follow `attemptLogRetentionDays` (default 90), and `false` still keeps everything.
migration: A catalog notification that allows push needs `templates.push`, otherwise the app does not boot. `data` other than `target` no longer reaches the push provider for catalog notifications; a client that read it from the push payload must read it from the in-app entry.
-->
