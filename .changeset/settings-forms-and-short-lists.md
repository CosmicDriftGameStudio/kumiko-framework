---
"@cosmicdrift/kumiko-ai-agent": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-document-designer": patch
---

Calmer forms and short lists in the browser, and a database search adapter for apps without a search server.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Forms and settings look the same everywhere
detail: Switch-only settings save at once and offer Undo. An action form without inputs opens as a dialog. Read-only values show as text, destructive actions stand apart from Save, and short lists drop search, filters and columns that say the same everywhere.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: List search can run on the database
detail: createDatabaseSearchAdapter matches plaintext fields without a search server. Fields with personal data still need the search server.
-->

<!-- kumiko-changes
feature: mail-foundation
type: improvement
title: Test your mail server and see how the sender looks
detail: mail-foundation:write:send-test mails the calling admin's own address through the stored settings, limited to 10 per hour, with plain-language reasons. The choices and the sender address field now say who sends and how to add a name.
-->

A settings mask can carry action buttons; the mail settings have "Send test email".
The notification pages say at the top whether an alarm reaches you, with one button to try or fix it. New options of the delivery feature: `pushStartsOn` hides phone switches until that date and names it, `audienceNoteKey` adds one sentence about who gets alarms.
The single switch for marketing mail shows "on" while any marketing type is still on, so switching it off reaches every type and Undo never turns one on.

Existing options: `hidden` and `hideOnNarrow` are fixed per screen, but only the loaded rows say whether a column tells them apart (`onlyWhenDiffering`); a status column must stay even when all rows agree, so this cannot apply to every column.
