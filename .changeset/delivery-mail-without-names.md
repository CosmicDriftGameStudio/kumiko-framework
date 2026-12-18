---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Forwarded notification mails and the unsubscribe page no longer name workspaces or people.

<!-- kumiko-changes
feature: delivery
type: fix
title: Notification mails and the unsubscribe page name no workspace and no person
detail: The footer of a notification mail with a fixed team default said who set it and in which workspace; the unsubscribe page named every workspace of the recipient and the person. A forwarded mail or a shared link gave those names away. Both texts now say "your workspace" or "another workspace" and never a name; the names stay in the notification settings in the app. The translation keys `mail.footerNote.reasonLockedRemoved`, `mail.footerNote.reasonLockedRemovedWhenUnread`, `mail.unsubscribe.scopeWorksDoneIn` and `mail.unsubscribe.scopeLockedRemoved` are gone in every language; `mail.footerNote.reasonLocked`, `mail.footerNote.reasonLockedWhenUnread`, `mail.unsubscribe.scopeWorks` and `mail.unsubscribe.scopeLocked` lose their `{workspace}`, `{workspaces}` and `{person}` placeholders. The answer of `delivery:query:unsubscribe-plan` no longer carries `tenantName` and `lockedBy` per entry.
migration: Delete own translations of the four removed keys and drop the `{workspace}`, `{workspaces}` and `{person}` placeholders from own translations of the other four.
-->
