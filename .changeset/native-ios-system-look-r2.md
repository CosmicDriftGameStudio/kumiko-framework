---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

iPhone system look, round 2: native lists leave out columns the view hides; list titles are regular weight unless the column has `emphasis` or the row is unread; a labelled time column shows as a "Label: value" line instead of the trailing time (the own sessions list now reads "Zuletzt aktiv" with date and time); a record page leaves out a field its figure tile already shows, a figure that is only a dash and a tab count of 0; the account page and lists get large titles and room below for the floating search capsule; the to-do title on the home page wraps to two lines; `NativeMailRow` takes a `symbol`. Outbox: a request cut off by timeout or abort is sent again and the entry says "No connection to the server" (before it was marked as failed unexpectedly); `enqueue` takes a `title` shown in the list; the list is a grouped list with swipe actions "Delete" and "Send again" on the iPhone.

<!-- kumiko-changes
feature: renderer
type: improvement
title: iPhone system look polish and outbox retry after cut-off requests
detail: NativeMailRow gets symbol; OutboxEnqueueInput gets title; AbortError and TimeoutError from an outbox sender count as missing network and retry; new i18n keys kumiko.native.outbox.error.noConnection, .serverUnavailable and kumiko.native.outbox.sendAgain; sessions.mine shows lastSeenAt as a full timestamp.
migration: none
-->
