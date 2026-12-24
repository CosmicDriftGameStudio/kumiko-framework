---
"@cosmicdrift/kumiko-framework": patch
---

Closing the Redis broker twice no longer throws at shutdown.

<!-- kumiko-changes
feature: framework
type: fix
title: A second close of the Redis broker no longer fails
detail: When both the app and the server closed the Redis broker, the second `close()` rejected because the connection was already gone, and the log showed an error on a clean shutdown. Every further `close()` now waits for the end of the first.
migration: None.
-->
