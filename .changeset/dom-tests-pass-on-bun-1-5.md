---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

The tests of both packages also pass on Bun 1.5.0. Nothing changes for apps.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The tests of renderer and bundled-features also pass on Bun 1.5.0
detail: Bun 1.5.0 ends module mocks with the test file that made them and evicts loaded importers when a module is mocked again. The react-native alias of the native tests is now a preload and the safe-area mock is registered once. Only test files changed; apps need to do nothing.
-->
