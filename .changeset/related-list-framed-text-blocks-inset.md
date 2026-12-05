---
"@cosmicdrift/kumiko-renderer": patch
---

A framed relatedList card with `display: "textBlocks"` pads its body like a photo-grid card, so facet chips above the blocks sit inside the card edge instead of on it; the blocks drop their own inset there and line up with the card title.

<!-- kumiko-changes
feature: renderer
type: fix
title: facet chips over text blocks sit inside a framed card
detail: A framed relatedList card with display "textBlocks" now pads its body like a photo-grid card. Before, the facet toolbar above the blocks touched the card border while the blocks had their own 16px inset. Inside a framed card the blocks drop that inset and line up with the card title; outside one they keep it.
-->
