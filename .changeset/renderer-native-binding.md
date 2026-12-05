---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-guards": patch
---

First part of the native binding: Button, DataTable, Text and Heading render on React Native from the server schema, and a guard counts how many primitives are bound.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native binding (preview) under @cosmicdrift/kumiko-renderer/native
detail: The binding uses React Native and React Navigation and no Expo package. The subpath exists in the workspace only (kumiko.workspaceOnlyExports); the published package does not contain it yet. Four of the 45 CorePrimitives are bound, the rest render a placeholder. guard-native-parity reports "native n of N" and keeps the web-only list in .kumiko-native-parity-baseline.json from growing. guard-renderer-boundaries forbids Expo, react-dom and web imports inside src/native. Not ready for apps yet; samples/native-shell shows the shell against a running server.
-->
