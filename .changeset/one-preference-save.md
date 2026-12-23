---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Web and app save a notification choice through one hook, `usePreferenceSave`, and share the sentences about differing and fixed values (`differenceLinesOf`, `lockLinesOf`). In the app a switch stays locked until "Undo" has written the old choice back, as on the web; before, a tap in between could be overwritten.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Web and app share the code that saves a notification choice
-->
