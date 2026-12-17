---
"@cosmicdrift/kumiko-renderer": patch
---

In the native app a list or page opened before stays readable without a network, with a line "No connection, as of 8:12".

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native lists and detail pages keep their last answer and say when it is from
detail: `createQueryHub` takes `retainedAnswers`, and `DispatcherProvider` passes it on: that many answered queries stay in memory (never on disk) after their screen closes, the oldest dropped first. The native app keeps 60. Opening such a list or page shows the old data at once and reloads; if the reload fails with a network error, the data stays and a quiet line "No connection, as of 8:12" with a retry button stands above it (new text key `kumiko.native.stale.offlineAsOf`, all language packs). A refusal (401, 403, not found) clears the entry instead. The default 0 leaves the browser as it was. `useQuery` also returns `answeredAt`, the time of the last successful answer, and `QueryErrorBanner` takes an optional `answeredAt`.
migration: None. A fake `QueryHub` needs `getAnsweredAt`.
-->
