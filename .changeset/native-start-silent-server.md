---
"@cosmicdrift/kumiko-renderer": patch
---

The app no longer stays blank at start while a server accepts the connection but never answers: after 5 seconds it opens from the stored user.

<!-- kumiko-changes
feature: renderer
type: fix
title: A silent server no longer keeps the app blank at start
detail: With a stored device session the question who is signed in waits 5 seconds, then the app opens as it does without network and asks again on the next return or connection. The renewal of an expired token is not cut off, because it rotates the device secret.
migration: None.
-->
