---
"@cosmicdrift/kumiko-renderer": patch
---

The native "Not native yet" footer defaults to development builds.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native gap footer only in development builds
detail: showGaps of KumikoNativeApp and KumikoNativeRoot defaults to React Native's __DEV__ instead of true, so end users of a release build no longer see the gap list; the KUMIKO_NATIVE_GAPS log line through onGapLine is unchanged and showGaps still overrides.
-->
