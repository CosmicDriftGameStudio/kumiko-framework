---
"@cosmicdrift/kumiko-renderer": patch
---

Native file and image upload, file and photo display, copy and share.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native file, image, copy and share
detail: The native renderer draws file, image and files-dropzone inputs, FileValueList, PhotoGrid, CopyButton, ShareButton and the copy controls of SecretReveal and KeyValueList instead of placeholders. Device access comes through the new optional `copyText`, `pickDocuments`, `pickImage` and `openFile` entries of `NativeSystemControls`; an entry the binding lacks leaves its control out without a gap. Uploads post to `/api/files` with the bearer token. `buildFileUploadFormData`, `FileUploadFailedError` and `uploadErrorKey` moved out of `web/` so native shares them; the `web` exports are unchanged.
-->
