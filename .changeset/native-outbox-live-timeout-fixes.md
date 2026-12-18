---
"@cosmicdrift/kumiko-renderer": patch
---

Native app fixes: only a request that never reached the server (`NetworkUnreachableError`, a TypeError subclass thrown by `createBearerFetch` and `createRenewingFetch`, exported from `@cosmicdrift/kumiko-renderer/native` for senders in `outboxSenders`) counts as missing network in the outbox, so a bug in a sender fails its item instead of blocking the younger ones; an item left on "sending" after a failed write is tried again; an item a replaced runner puts back to waiting is sent by the current one; a failing clean-up at start no longer hides the loaded items; the live stream may renew once more after the last subscriber left during a renewal; a lock that is no longer available ends the session as "lock-unavailable" without calling `onSignedOut`; a query ends after the timeout even when the session renewal behind it hangs.

<!-- kumiko-changes
feature: renderer-native
type: fix
title: Native outbox, live stream, app lock and query timeout fixes
detail: Outbox senders that throw a plain TypeError now fail the item (errorKey kumiko.native.outbox.error.unexpected) instead of being retried as missing network; throw NetworkUnreachableError, imported from @cosmicdrift/kumiko-renderer/native, for a real network failure. SessionEndReason gains "lock-unavailable", reported by onSessionEnded; onSignedOut is no longer called for it.
migration: none
-->
