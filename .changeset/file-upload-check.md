---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

`createFilesFeature({ uploadCheck })` lets an app refuse uploads while it locks a tenant's writes.

<!-- kumiko-changes
feature: files
type: improvement
title: Apps can refuse file uploads per tenant
detail: `POST /api/files` stores a file without passing a write handler, so an app that locks writes by wrapping its handlers (unsigned contract, ended plan) still accepted uploads. `createFilesFeature({ uploadCheck })` runs for signed-in callers before the body is read; a returned write failure answers with its status, code and `i18nKey`, and the upload widgets show that text. Reading and deleting files are unaffected, anonymous uploads of public forms too.
migration: None. Apps without `uploadCheck` behave as before.
-->
