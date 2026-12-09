---
"@cosmicdrift/kumiko-framework": patch
---

File downloads answer byte-range requests and serve audio and video with their declared type, so native players can stream them.

<!-- kumiko-changes
feature: framework
type: fix
title: Byte ranges and media types for file downloads
detail: GET /api/files/:id and shared file links send Accept-Ranges, answer a single Range with 206 or 416, and keep a declared audio/* or video/* type instead of application/octet-stream. Markup bytes still go out as octet-stream.
-->
