---
"@cosmicdrift/kumiko-bundled-features": patch
---

The merged PDF a letter's approve or prepare run uploaded is removed when another run stored the preparation first, instead of staying orphaned in file storage.

<!-- kumiko-changes
feature: letter-foundation
type: fix
title: No orphaned uploads when approval and preparation overlap
detail: When the prepare job and an approval run at the same time, the run that loses no longer leaves its uploaded merged PDF in storage; the upload is deleted after the commit.
-->
