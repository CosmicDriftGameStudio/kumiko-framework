---
"@cosmicdrift/kumiko-bundled-features": patch
---

Forgetting a user without a resolvable file storage no longer purges their `fileRef` rows while leaving the files behind: the rows stay and the delete hook reports `incomplete` with `missing_file_storage`. In the nightly forget cleanup the account is still set to `Deleted` and not picked up again; the rows remain as the trace of the files, and `forget-subject` removes them once the storage is configured. `forget-subject` still fails as a whole without a storage when the person has a file in a personal file field or an open upload for one.

<!-- kumiko-changes
feature: user-data-rights-defaults
type: fix
title: File rows stay when their files cannot be deleted
detail: Without a file storage the rows are kept and reported as incomplete (missing_file_storage) instead of being purged, which orphaned the files.
-->
