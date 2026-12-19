---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Team notification settings: under a fixed default the page counts only people who chose more than the default. Until now it also listed people whose weaker choice the default had lifted, under "has chosen more". The note about the combined email now says that with "Never" no email arrives, urgent or not.

<!-- kumiko-changes
feature: delivery
type: fix
title: The team page counts only stronger choices under a fixed default
detail: With a locked team default the page listed every member whose stored choice differed, under "has chosen more", even when the choice was weaker and the default had lifted it. Those members no longer count.
migration: None.
-->
