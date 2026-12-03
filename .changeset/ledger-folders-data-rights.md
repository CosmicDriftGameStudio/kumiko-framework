---
"@cosmicdrift/kumiko-bundled-features": patch
---

ledger joins the GDPR export, forget and tenant-destroy flows, and folders now purges its rows on tenant destroy.

<!-- kumiko-changes
feature: ledger
type: fix
title: ledger and folders data are exported, erased and destroyed with the account
detail: tenant-lifecycle now hosts tenantData destroy hooks for ledger and folders (archive first, so a rebuild cannot restore rows; they no-op when the feature is not mounted, so neither needs tenant-lifecycle). ledger also registers userData export and delete hooks for account, transaction and schedule; the delete only acts for a single-user tenant and never on anonymize. Destroying a tenant no longer leaves its folders or ledger rows behind.
-->
