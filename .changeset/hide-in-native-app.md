---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A dashboard panel can stay out of the native app with `hideInNativeApp: true`, while the browser shows it at every width.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A dashboard panel can be left out of the native app
detail: `hideInNativeApp: true` on a dashboard panel or a stat-group child leaves it out of the native app at every width, and the app runs no query for it. The browser shows it unchanged, also on a phone. Use it for content the app must not or need not show, such as a plan notice with a price or a setup checklist. `hideOnNarrow` keeps its meaning. Boot rejects a stat-group whose children all leave the native app (rule `dashboard/stat-group-child-hide-on-narrow`); set `hideInNativeApp` on the whole group instead.
migration: None.
-->
