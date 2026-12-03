---
"@cosmicdrift/kumiko-framework": patch
---

The PII backfill owner re-key now moves jsonb personal fields from the tenant key to the owner's user key instead of failing on their ciphertext.

<!-- kumiko-changes
feature: framework
type: fix
title: PII owner re-key handles jsonb fields
detail: The boot backfill's tenant-to-user re-key (rekeyTenantKeyedOwnerFields) no longer fails with "holds a jsonb ciphertext" on jsonb personal fields; it decrypts and re-encrypts them in the jsonb format under the owner's key.
-->
