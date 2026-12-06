---
"@cosmicdrift/kumiko-renderer": patch
---

Photo grids and image columns now show images from same-origin paths such as signed file links, not only absolute http(s) URLs.

<!-- kumiko-changes
feature: renderer
type: fix
title: Same-origin image URLs in photo grids and image columns
detail: imageUrlField and image fileDisplay accept same-origin paths like /api/files/link/..., so images from the app's own file store render instead of a placeholder.
-->
