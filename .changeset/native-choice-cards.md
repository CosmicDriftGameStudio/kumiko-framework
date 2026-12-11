---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Native radio cards, descriptions on detail pages, a native export section and the app font everywhere.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native choice cards, page descriptions, export section and fonts
detail: A select field with display radio and radioVariant card draws grouped rows on the native app, with a tone dot, a description line and a check on the chosen row. The new optionDescriptions on select fields (translation keys, like optionTones) feed the description on web and native. radioVariant now reaches the client schema. Native record pages show the screen description above and each section description as a footnote. The privacy export section is platform neutral; the native app mounts NativeExportSection from bundled-features/user-data-rights/native with its own URL opener. Headers, tab bar, sidebar and inputs on native use the app font.
-->
