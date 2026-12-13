---
"@cosmicdrift/kumiko-renderer": patch
---

Holding a list row on the iPhone shows a card with the row's title and first fields above the menu.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Preview card above the menu of a held list row on iPhone and iPad
detail: The Menu entry of NativeSystemControls takes an optional preview (title and label/value rows) and the list hands it the row's title and up to five filled columns. The iPhone binding passes it to the menu package, which needs the patch in samples/native-shell/patches; without it the menu opens alone as before.
-->
