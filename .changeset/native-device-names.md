---
"@cosmicdrift/kumiko-bundled-features": patch
---

The signed-in devices list names the native iOS and Android apps.

<!-- kumiko-changes
feature: sessions
type: bugfix
title: Native apps have a device name
detail: A session started in a native app had no device name, because React Native sends no browser user agent. It now reads iOS or Android.
-->
