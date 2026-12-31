---
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The `/on-demand` entry of the locale packages counts as client-safe. The runtime-isolation guard of an app rejected it as a server entry, so no app could use it in browser code.

<!-- kumiko-changes
feature: locale-de
type: fix
title: The on-demand entry of the locale packages passes the runtime-isolation guard
detail: `@cosmicdrift/kumiko-locale-<x>/on-demand` is marked as browser code, like `/web`. Before, an app importing it from a client entry failed the runtime-isolation guard with "browser code imports the [runtime] entry".
-->
