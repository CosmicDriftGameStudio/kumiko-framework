---
"@cosmicdrift/kumiko-framework": patch
---

The app tsconfig preset no longer declares `*.png` as a string module.

<!-- kumiko-changes
feature: framework
type: fix
title: App preset no longer types png imports as string
detail: Under Metro and React Native a png import resolves to a number, so the preset's `*.png` string declaration conflicted with app-side declarations. The Bun-loader types for md, txt and fonts stay; apps declare `*.png` themselves.
-->
