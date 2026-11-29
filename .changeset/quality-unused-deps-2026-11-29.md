---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

Drop dependencies nothing imports: `i18next` from the framework and `jsdom` from the renderer (DOM tests run on happy-dom). The root no longer pins `undici` and `js-yaml`; the versions the lockfile resolves without the pins carry no known advisory.

<!-- kumiko-changes
feature: framework
type: fix
title: Unused dependencies removed
detail: The framework package no longer depends on i18next and the renderer package no longer depends on jsdom. Neither was imported. Apps that use i18next themselves keep their own dependency on it.
-->
