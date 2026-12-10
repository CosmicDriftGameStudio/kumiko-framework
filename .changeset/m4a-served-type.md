---
"@cosmicdrift/kumiko-framework": patch
---

Voice recordings (`.m4a`) are served as `audio/mp4` again, so iPhones play them.

<!-- kumiko-changes
feature: files
type: fix
title: m4a files are served as audio/mp4
detail: Bun names an uploaded .m4a audio/x-m4a whatever the client declared, and the download route answered with application/octet-stream, which AVPlayer refuses. audio/x-m4a and audio/m4a now count as audio/mp4, for files already stored too.
-->
