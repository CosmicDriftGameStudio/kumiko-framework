---
"@cosmicdrift/kumiko-renderer": patch
---

A form that shows an error banner no longer logs React's missing `key` warning.

<!-- kumiko-changes
feature: renderer
type: fix
title: Form error banners render without a React key warning
detail: RenderEdit handed its error banners to the form as a list without keys, so React logged "Each child in a list should have a unique key prop" in development as soon as one was shown.
migration: None.
-->
