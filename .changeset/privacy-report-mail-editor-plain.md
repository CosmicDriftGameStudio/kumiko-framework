---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-document-designer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Web apps can opt in to a privacy page with one box per action (`privacy-center`) and to a one-card report page (`report-page`, needs `helpdeskClient()` from `helpdesk/web`), both through `adaptSchema`. The mail editor shows labelled fields, full language names, example values in place of placeholder names and a taller preview. An incomplete verification link offers to send a new one.

<!-- kumiko-changes
feature: user-data-rights
type: improvement
title: Optional one-box privacy and report pages, plainer mail editor
detail: Opt in through adaptSchema with privacy-center and report-page. Apps that do not opt in keep their pages.
-->
