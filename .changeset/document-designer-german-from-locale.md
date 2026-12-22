---
"@cosmicdrift/kumiko-document-designer": minor
---

The template overview and the layout editor take their German texts from `@cosmicdrift/kumiko-locale-de`, like every bundled feature. The bundle shared by server and client (`DOCUMENT_DESIGNER_I18N`) carried a second, identical copy of 419 German texts and is now English only. The texts of the PDF template editor keep the German and Spanish copy the package ships.

<!-- kumiko-changes
feature: document-designer
type: breaking
title: German texts of the template overview come from the German language package
detail: The bundle shared by server and client held the German text next to the English one, and locale-de held the same 419 texts again. Apps that mount `localeDe()` and `localeDeClient()` see the same texts as before; with `address: "formal"` the formal wording now has a single source. An app that shows the document designer in German without the language package sees these texts in English.
migration: Check that the app mounts `localeDe()` on the server and `localeDeClient()` on the client if it shows the document designer in German. Nothing to do when it does.
affects: documentDesignerClient, document-designer
-->
