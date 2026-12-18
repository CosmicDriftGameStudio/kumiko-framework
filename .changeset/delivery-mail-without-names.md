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
detail: The footer of a notification mail with a fixed team default said who set it and in which workspace; the unsubscribe page named every workspace of the recipient and the person. A forwarded mail or a shared link gave those names away. The reason sentence in the mail footer and the scope text of the unsubscribe page now name no workspace and no person ("your workspace", "this workspace", "another workspace"); the names stay in the notification settings in the app, and the sender branding in the page header is unchanged. When the workspace of the mail itself is locked the page says so first with the new key `mail.unsubscribe.scopeLockedHere` and then, instead of `mail.unsubscribe.scopeWorks` and `scopeWorksDone`, uses the new keys `mail.unsubscribe.scopeWorksElsewhere` and `mail.unsubscribe.scopeWorksElsewhereDone`; when every workspace is locked it adds no scope sentence. The translation keys `mail.footerNote.reasonLockedRemoved`, `mail.footerNote.reasonLockedRemovedWhenUnread`, `mail.unsubscribe.scopeWorksDoneIn` and `mail.unsubscribe.scopeLockedRemoved` are gone in every language; `mail.footerNote.reasonLocked`, `mail.footerNote.reasonLockedWhenUnread`, `mail.unsubscribe.scopeWorks` and `mail.unsubscribe.scopeLocked` lose their `{workspace}`, `{workspaces}` and `{person}` placeholders. The answer of `delivery:query:unsubscribe-plan` no longer carries `tenantName` and `lockedBy` per entry and gains `linkTenantId`; the answer of `delivery:write:unsubscribe-user` no longer carries `lockedBy`.
migration: Add own translations of `mail.unsubscribe.scopeLockedHere`, `mail.unsubscribe.scopeWorksElsewhere` and `mail.unsubscribe.scopeWorksElsewhereDone`. Delete own translations of the four removed keys and drop the `{workspace}`, `{workspaces}` and `{person}` placeholders from own translations of the other four.
-->
