---
"@cosmicdrift/kumiko-framework": patch
---

Voice recordings (`.m4a`) play on iPhones, and recordings made on Android are accepted.

<!-- kumiko-changes
feature: framework
type: fix
title: m4a recordings play on iPhones and upload from Android
detail: Bun names an uploaded .m4a audio/x-m4a whatever the client declared, and the download route answered with application/octet-stream, which AVPlayer refuses; audio/x-m4a and audio/m4a now count as audio/mp4, for files already stored too. An .m4a with the generic mp4 brands (Android's recorder) was rejected as unrecognized; it is now accepted when all its tracks are sound tracks.
-->
