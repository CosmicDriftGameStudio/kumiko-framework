---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A notification can name its occasion with `subjectKey`; when the occasion falls away, `delivery:write:withdraw` withdraws what is still waiting, marks the in-app messages as resolved and lets the next push replace the old one on the lock screen.

<!-- kumiko-changes
feature: delivery
type: breaking
title: Withdraw notifications whose occasion fell away
detail: notify() takes an optional subjectKey (1 to 200 characters, no personal data). delivery:write:withdraw (system role only, call it with dispatch.writeAs from a job) records the withdrawal per tenant; waiting sends, also the mail only if unread, end as skipped with the reason withdrawn (shown as Zurückgezogen in the log). The in-app message counts as read and carries resolvedAt, the bell shows a Resolved badge instead of an unread dot. Push sends a collapse key derived from the subjectKey (APNs apns-collapse-id, FCM tag), so the next push replaces the old one; Expo has no such field.
affects: createDeliveryFeature, createChannelInAppFeature, createChannelPushFeature
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the table `read_delivery_withdrawals` and the nullable columns `subject_key` and `resolved_at` (plus an index on tenant and subject key) to `in_app_messages`. InAppInboxRow gains `resolvedAt: string | null`; code that builds such rows by hand adds it.
-->
