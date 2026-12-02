---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A dashboard list panel can fill its title from the query answer with `labelParams`, as a progress-list panel already can.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Dashboard list panels take a dynamic title through labelParams
detail: DashboardListPanel accepts the optional labelParams (placeholder name to top-level answer field), e.g. label "{done} of {total}" with labelParams { done: "done", total: "total" }. The title is filled from the query answer in the table and in the narrow cards and line view; until the answer arrives the placeholders are empty.
-->
