---
"@cosmicdrift/kumiko-renderer": patch
---

Two native DOM tests no longer depend on file order and timing.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native audio and swipe DOM tests independent of file order and timing
detail: Test-only. The date picker mock of the iOS swipe row test carries the Android export, because test files can share a process. The audio row tests wait until the player has reported its length, which happens one effect after the button appears.
-->
