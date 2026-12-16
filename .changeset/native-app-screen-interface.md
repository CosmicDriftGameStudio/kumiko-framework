---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

App screens on the native shell reach camera, recording and upload through `@cosmicdrift/kumiko-renderer/native`: it exports `useSystemControls`, `useNativeFileServer` and `AudioRecorderSheet`. `NativeSystemControls` gains optional `biometrics`, `network` and `fileStore`. `visibleScreens` on `KumikoNativeRoot` and `KumikoNativeApp` is an allow list for the start page menu, search and plus menu. A dashboard panel takes `hideOnNarrow: "web"` to hide on a narrow web window only.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native app screens reach device controls, visibleScreens and hideOnNarrow "web"
detail: The native entry point exports useSystemControls, useNativeFileServer and AudioRecorderSheet so a hand-built screen can take a photo, record and upload with the session token. NativeSystemControls gets optional biometrics, network and fileStore entries that a binding supplies. KumikoNativeRoot and KumikoNativeApp take visibleScreens, an allow list of qualified screen names for the menu, search and plus menu (hiddenScreens still removes on top; display only). Dashboard panel hideOnNarrow is now true or "web"; "web" hides on a narrow web window only and the native start page keeps the panel. The push capability note no longer says server delivery is missing.
migration: None.
-->
