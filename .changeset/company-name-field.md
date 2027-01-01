---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-document-designer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The company data screen has a field for the company name, and documents print it.

<!-- kumiko-changes
feature: tenant
type: improvement
title: Company name in the company data screen
detail: First field of the contact section and first letterhead line. `{{tenantName}}` in document PDFs prints it when set and the tenant's name otherwise. `readCompanyName` from `renderer-mail-html` returns the same name for table PDFs.
-->
