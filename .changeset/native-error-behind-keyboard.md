---
"@cosmicdrift/kumiko-renderer": patch
---

Native forms: when a save is refused and the error lies behind the on-screen keyboard, the keyboard closes so the message is readable.

<!-- kumiko-changes
feature: renderer
type: fix
title: A refused save no longer hides its message behind the keyboard
detail: The native form scrolls to its first error, or to the error banner, unless that one is already in view. The check compared it with the form surface only, and the on-screen keyboard lies over that surface without shrinking it, so a message under the keyboard counted as shown and nothing happened. The form now closes the keyboard in that case and then scrolls if it still has to.
migration: None.
-->
