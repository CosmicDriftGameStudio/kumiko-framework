---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native shell draws charts and opens images full screen. A hand-built screen without a native component shows an "open on the web" page, and `kumiko check` warns about hand-built screens without a native decision.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native charts and image viewer
detail: The native shell draws line, stacked column and segment bar charts and opens images in a full-screen viewer with paging and swipe-down to close.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Web-only page for hand-built screens in the native shell
detail: A custom screen without a native component shows "Only available on the web" with an "Open on the web" button that opens the screen's web address (`webUrl` of the shell, default the server address). In development the shell logs the affected screens once.
-->

<!-- kumiko-changes
feature: cli
type: improvement
title: kumiko check warns about hand-built screens without a native decision
detail: The agent step of `kumiko check` lists custom screens that declare neither `native: "web-only"` nor `native: "implemented"`. The warning does not fail the run.
-->

<!-- kumiko-changes
feature: types
type: improvement
title: native field on custom screens
detail: A custom screen can declare `native: "web-only"` or `native: "implemented"` to state whether the native app has its own component.
-->
