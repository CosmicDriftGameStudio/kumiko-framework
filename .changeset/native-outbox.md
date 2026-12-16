---
"@cosmicdrift/kumiko-renderer": patch
---

The native app keeps what a user captures without network and sends it later. `useOutbox()` from `@cosmicdrift/kumiko-renderer/native` stores an entry with its files in `fileStore` and resolves once it is durable; `outboxSenders` on `KumikoNativeApp` sends each `kind`. The app schema is cached per server and user, so a start without network opens the app.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native outbox for capturing without network
detail: useOutbox() returns items, enqueue, retry and discard. enqueue copies the files into systemControls.fileStore and writes the entry last; without fileStore it rejects with OutboxUnavailableError. KumikoNativeApp takes outboxSenders, one OutboxSender per kind, which gets the dispatcher, the native file server, storedFile and saveProgress (durable before it resolves). Entries go out one at a time, oldest first, only for the signed-in user in the session's tenant (NativeAppUser gains tenantId from the server answer), each at most once per round so a refused entry never holds back younger ones, on enqueue, network back, foreground, sign-in and a timer of 5, 15, 30 and 60 seconds, then every minute. Network errors, 5xx and 429 are retried, never failed; outboxOutcomeOfError maps a DispatcherError; with the id the sender creates its record under, a record that already exists counts as sent. A line at the top shows "No connection" and the waiting count; its sheet offers "Try again" and "Delete" for failed entries. Signing out with waiting entries asks one question with their count. The app schema is cached in fileStore per server, user and tenant, shown after 3 s on a slow answer, used when the request does not reach the server, never on 401 or 403, refreshed when the network returns and deleted on sign-out. fetchNativeAppSchema reports a request that never reached the server as kind "unreachable" instead of "failed".
migration: None. Code that switches over fetchNativeAppSchema results handles the new "unreachable" kind like "failed".
-->
