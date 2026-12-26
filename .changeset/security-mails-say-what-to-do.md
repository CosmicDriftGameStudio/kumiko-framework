---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Security, export and deletion mails name the account, the time in the recipient's zone and what to do if it was not you.

Deletion mails name the grace period that really applies, export and deletion mails show local time, the account line follows the first sentence, mails with a button say "click the button", and buttons in stored mail templates keep their distance to the next block.

<!-- kumiko-changes
feature: framework
type: fix
title: Security and data mails say what happened and what to do
detail: Times use the recipient's language and time zone. The new template placeholders are optional, so stored templates keep working.
-->
