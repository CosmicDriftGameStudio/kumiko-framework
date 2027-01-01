---
"@cosmicdrift/kumiko-bundled-features": patch
---

`forget-subject` on a user account now does the whole Art. 17 erasure when `user-data-rights` is mounted: it runs every `EXT_USER_DATA` delete hook in all current and former tenants and removes the user's export bundles, in the same transaction and before the key is erased. Until now it only closed the account, and the forget cleanup never picked a `Deleted` account up again, so everything not encrypted under the user's key stayed. To repair such an account, run `forget-subject` on it again. The response has a new `incomplete` list (`tenantId`, `entityName`, `reason`), empty when nothing was left over.

<!-- kumiko-changes
feature: crypto-shredding
type: fix
title: forget-subject erases all data of a user account
detail: forget-subject on a user account now also runs the delete hooks of every feature and removes the export bundles. Run it again on accounts you forgot earlier; their leftovers are removed. The response lists incomplete items.
-->
