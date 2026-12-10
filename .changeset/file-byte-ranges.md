---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

File downloads answer byte-range requests and serve audio and video with their declared type, so native players can stream them.

<!-- kumiko-changes
feature: framework
type: fix
title: Byte ranges and media types for file downloads
detail: GET /api/files/:id and shared file links send Accept-Ranges, answer a single Range with 206 or 416, and keep a declared audio/* or video/* type instead of application/octet-stream. Markup bytes still go out as octet-stream. Storage providers can set `readsByteRanges: true` and honor the optional `range` of `readStream` (built-in local, in-memory and S3 do); other providers get the full stream sliced by the route.
-->
