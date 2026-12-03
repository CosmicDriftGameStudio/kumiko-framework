---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

List screens can export their current filtered selection as CSV through the new `exportCsv` toolbar action, and the audit log uses it.

<!-- kumiko-changes
feature: audit
type: improvement
title: CSV export for the audit log and a reusable exportCsv toolbar action
detail: ToolbarAction gains kind "exportCsv" (query returns { fileName, csv }, called with the list's filter input without paging or sorting; shown on web only, boot rejects an unknown query). audit:query:export reuses the list's filters and tenant scope, writes time, event, object, object id and actor without payload, refuses more than 10 000 rows, and the tenant audit log shows "Export as CSV".
-->
