---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Renderer fixes: the native sign-in page keeps its form first in the reading order and does not remount on rotation; a struck-through card row also strikes pills and the lead; a query-batch slot without its own status counts as a server failure (500) instead of the batch's 200; wizard progress and write forms in one edit screen keep their input across a window resize (write forms get the section position in their memory key); a node with its own screen stays in the native nav when all its children are hidden; the "forgot password" confirmation of a signed-in user no longer promises a sign-in in the app (new text key `kumiko.native.emailRequest.sentSignedIn`); iOS filter segments measure wide (CJK) labels as two characters; the iOS row preview is no longer rebuilt on every render; text file fields refuse files over 5 MB and unreadable files with a message (new key `kumiko.field.file-input.unreadable`); `DataTableServerGroups.onHeaderVisible` documents that its identity must change when the groups reset.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native sign-in order, wizard memory, file input limits and smaller review fixes
detail: Sign-in reading order and rotation, wizard progress and write forms keep their input on resize, signed-in password reset confirmation text, CJK-aware filter segments, text file fields refuse files over 5 MB or unreadable ones with a message, query-batch slots without status count as failures. New text keys kumiko.native.emailRequest.sentSignedIn and kumiko.field.file-input.unreadable.
affects: all
migration: none
-->
