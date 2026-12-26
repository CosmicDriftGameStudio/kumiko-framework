---
"@cosmicdrift/kumiko-framework": patch
---

The app schema no longer warns about `table: { density: undefined }`.

<!-- kumiko-changes
feature: framework
type: fix
title: A list that opts out of the density default no longer trips the JSON-safety warning
detail: `table: { density: undefined }` opts a list out of the app-wide density default, like `export: undefined`. buildAppSchema dropped only the export key, so every app that mounts auth-passkey logged "output is not JSON-safe" for the passkey list. Both keys are dropped now.
-->
