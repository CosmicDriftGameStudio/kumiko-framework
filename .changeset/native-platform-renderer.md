---
"@cosmicdrift/kumiko-renderer": patch
---

A read-only field whose renderer names a React cell for the web and `native: { format: "file" }` for the phone now draws the file line in the native app, with a tap that opens the preview, instead of the raw file id and a "fieldRenderer not registered" warning. A renderer with only the React cell keeps showing the plain value.

<!-- kumiko-changes
feature: renderer
type: fix
title: A native read-only field takes the native format of a platform renderer
detail: `FieldRendererOutput` falls back to the `native` branch of `{ react: { __component }, native: { format } }` when the named React cell is not registered on the platform, so a native detail or form shows the file or image line for `native: { format: "file" | "image" }`. A registered cell, as on the web, stays in charge; without a `native` format the plain value and the warning stay as before.
migration: None.
-->
