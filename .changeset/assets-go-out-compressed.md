---
"@cosmicdrift/kumiko-server-runtime": patch
---

`kumiko build` writes a Brotli copy next to each script and stylesheet in `dist/assets/`, and `runProdApp` serves it to browsers that accept `br`.

<!-- kumiko-changes
feature: server-runtime
type: improvement
title: Scripts and styles reach the browser compressed
detail: The production server sent the app bundle uncompressed. The build now writes a .br file next to every script, stylesheet, SVG and JSON file in dist/assets, and runProdApp serves it when the request accepts br. One measured app start drops from 4.7 MB to 1.1 MB over the wire. Nothing to change in an app; rebuild and redeploy.
-->
