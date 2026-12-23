---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-testing": patch
---

The app schema, the registrar methods, the form controller, the live list updates and the edit view model are split into files with one job each. The production bundle, the PDF renderers, the handbook generator, the e2e generator and the file purge of a forgotten person read more simply. Behaviour stays the same, apart from the fix below.

<!-- kumiko-changes
feature: framework
type: improvement
title: App schema, registrar methods, form controller and live lists in files with one job each
-->

<!-- kumiko-changes
feature: crypto-shredding
type: fix
title: Forgetting a user deletes all their pending uploads even if one of them cannot be deleted
detail: The first pending upload whose bytes the storage refused to delete stopped the purge, so the person's other pending uploads stayed. Now every upload is tried and the first failure is reported at the end.
-->
