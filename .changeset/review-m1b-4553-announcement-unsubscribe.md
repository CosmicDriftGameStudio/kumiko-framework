---
"@cosmicdrift/kumiko-bundled-features": minor
---

Announcements are notices that unsubscribes must not hold back. A notification type with unsubscribe: true is now refused at boot like one with requiresOptIn (lifecycle-mails/announcement-unsubscribable).

<!-- kumiko-changes
feature: lifecycle-mails
type: breaking
title: An announcement type with unsubscribe fails boot
detail: Announcements are notices that unsubscribes must not hold back. A notification type with unsubscribe: true is now refused at boot like one with requiresOptIn (lifecycle-mails/announcement-unsubscribable).
affects: announcements, unsubscribe, lifecycle-mails/announcement-unsubscribable
migration: Remove `unsubscribe: true` from the notification type of every announcement, or use another notification type for it.
-->
