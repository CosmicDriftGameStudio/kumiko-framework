---
"@cosmicdrift/kumiko-renderer": patch
---

Native app on Android: an open keyboard no longer covers the last fields of a form; every page shrinks to the room above the keyboard.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native pages on Android make room for the keyboard
detail: Android draws edge to edge, so the window no longer shrank for the keyboard and a form that fits the screen could not scroll its last field into view. `KumikoNativeRoot` now gives every page the room above the keyboard. An app that wrapped its own page in a `KeyboardAvoidingView` for Android can drop it.
migration: None.
-->
