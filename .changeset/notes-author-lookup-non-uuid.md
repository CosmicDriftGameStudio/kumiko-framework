---
"@cosmicdrift/kumiko-bundled-features": patch
---

`add-note` skips the author name lookup for a writer whose id is not a uuid.

<!-- kumiko-changes
feature: notes-history
type: fix
title: add-note skips the author name lookup for a writer whose id is not a uuid
detail: Only tests and custom token verifiers produce such ids. The note is saved without an author name, the same result as in 0.428.0; the lookup changed with the tenant-bound token sessions in this release.
-->
