---
"@cosmicdrift/kumiko-bundled-features": patch
---

Branding logo routes warn when `BRANDING_LOGO_WRITE_SECRET` is too short, the logo content query uses `access.anonymous`, a Mollie response that fails schema validation during mandate setup is logged with payment, customer and tenant, and a PDF whose xref stream fields pdf-lib changed is refused instead of loaded unchecked.

<!-- kumiko-changes
feature: bundled-features
type: fix
title: Branding and Mollie webhook diagnostics, PDF decode budget fails closed
detail: Setting BRANDING_LOGO_WRITE_SECRET to fewer than 32 characters now logs a warning (without the value) instead of silently disabling the logo write routes. The Mollie mandate setup logs ResponseValidationError with paymentId, customerId and tenantId before rethrowing. loadPdfWithinDecodeBudget now rejects a PDF when the pdf-lib xref stream parser no longer has the fields the budget reads.
-->
