---
"@cosmicdrift/kumiko-bundled-features": patch
---

`forget-subject` on a user account now does the whole Art. 17 erasure when `user-data-rights` is mounted: it runs every `EXT_USER_DATA` delete hook in all current and former tenants and removes the user's export bundles, in the same transaction and before the key is erased. Until now it only closed the account, and the forget cleanup never picked a `Deleted` account up again, so everything not encrypted under the user's key stayed.

Across several tenants only a SystemAdmin erases: for anyone else, a user who is or was in another tenant than the caller's is refused with `target_user_in_other_tenants` before anything changes.

To repair an account forgotten earlier, run `forget-subject` on it again. This heals the data that is found through the user id. Data that is only found through the e-mail address (e.g. invitations sent to the user) cannot be located once the key is erased.

The response has a new `incomplete` list (`tenantId`, `entityName`, `reason`), empty when nothing was left over; `email_already_erased` marks a run on an account whose e-mail was no longer readable.

<!-- kumiko-changes
feature: crypto-shredding
type: fix
title: forget-subject erases all data of a user account
detail: forget-subject on a user account now also runs the delete hooks of every feature and removes the export bundles; across several tenants only SystemAdmin may. Run it again on accounts you forgot earlier to remove leftovers found through the user id. The response lists incomplete items, including email_already_erased.
-->
