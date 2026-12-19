---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Team notification settings: under a fixed default the page counts only people who chose more than the default. Until now it also listed people whose weaker choice the default had lifted, under "has chosen more". The note about the combined email now says that with "Never" no email arrives, urgent or not. The mail choice on the own settings page is a short list without search field, and its four choices fit the window. A person who fixed a team default sees "You set this for the team" on their own page instead of being asked to ask themselves. Select inputs get an optional `searchable: false`, which hides the search field and ignores typing; other lists are unchanged. On the team page a category that is a plain switch on the own page (such as the daily overview) is a switch there too: On writes "immediately", Off writes "never", an older stored value such as "collected" counts as On, and the row of people who chose themselves, the saved message and the note on a fixed default say On and Off instead of Immediately and Never. The delivery log shows "Test email" instead of "sender-test". The hint of the combined email no longer says "urgent" next to a topic called "Urgent tasks". The sender page tells to look in the spam folder after the test mail.

<!-- kumiko-changes
feature: delivery
type: fix
title: The team page counts only stronger choices under a fixed default
detail: With a locked team default the page listed every member whose stored choice differed, under "has chosen more", even when the choice was weaker and the default had lifted it. Those members no longer count.
migration: None.
-->
