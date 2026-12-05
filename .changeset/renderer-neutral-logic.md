---
"@cosmicdrift/kumiko-renderer": patch
---

Browser-free logic moved out of the web layer so a second binding can share it.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Cell text, input helpers, row selection and navigation helpers live in the shared layer
detail: Internal move only. Cell text, pager range, nav registry, screen lookup, number, date and timezone parsing, option groups, step-list selection, row selection, view columns, breadcrumb, target URL and the boot helpers no longer sit under web/. The exports of @cosmicdrift/kumiko-renderer/web are unchanged.
-->
