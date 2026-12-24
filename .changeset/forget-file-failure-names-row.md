---
"@cosmicdrift/kumiko-bundled-features": patch
---

A forget run that cannot delete a file names the entity and tenant it belongs to.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: A failed file deletion names its entity and tenant
detail: When the storage refused to delete a file held by a record of the forgotten user, the error of runForgetCleanup reported the entity as "<unknown>" and an empty tenant. It now carries both, as failures of delete hooks already did.
-->
