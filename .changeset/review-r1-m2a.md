---
"@cosmicdrift/kumiko-bundled-features": patch
---

<!-- kumiko-changes
feature: bundled-features
type: fix
title: Delivery locale, retention failures, own audit log, tenant destruction and batch docs corrected
detail: Delivery now resolves the recipient context for every notification template, so a wrapped template (declared arity 0) still gets the recipient's locale, and an invalid `defaultLocale` fails at setup. Data retention reports rows whose anonymization was rejected or failed as an `anonymize_failed` skip (once per entity) instead of silently counting nothing. `my-audit-log` includes events of the user's own tenant-agnostic account. Tenant destruction sweeps entity rows that reference the tenant once more right before the tenant is tombstoned. The generated OpenAPI documents `/api/query-batch` with its `results` slots instead of the `{ isSuccess, data }` envelope.
migration: none
-->
