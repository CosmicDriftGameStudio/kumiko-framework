---
"@cosmicdrift/kumiko-document-designer": patch
---

The German texts of the template overview and the layout editor now come only from `@cosmicdrift/kumiko-locale-de`, like the German texts of every other feature. The package carried a second, identical copy of 419 texts.

<!-- kumiko-changes
feature: document-designer
type: improvement
title: German texts of the template overview come from the German language package
detail: The bundle shared by server and client held the German text next to the English one, and locale-de held the same 419 texts again. The feature now ships English only, as every bundled feature does. With `localeDe({ address: "formal" })` the formal wording applies to these texts without a second source.
migration: None for apps that mount `localeDe()` and `localeDeClient()`. An app that shows the document designer in German without them now sees English there; mount both.
-->
