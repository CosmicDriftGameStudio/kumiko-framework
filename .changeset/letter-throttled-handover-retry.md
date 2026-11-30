---
"@cosmicdrift/kumiko-bundled-features": patch
---

A provider that throttles the handover no longer fails the letter. `LetterProvider.submit` may return `{ kind: "throttled", retryAfterMs }`: the letter goes back from `submitting` to `approved`, its reservation and claim are given back, and the submit job runs again after `retryAfterMs`. `letter-provider-letterxpress` answers a second HTTP 429 this way instead of `rejected`. The in-memory simulator takes `submit: { kind: "throttled", retryAfterMs, times }`.

<!-- kumiko-changes
feature: letter-foundation
type: fix
title: A throttled handover is retried instead of failing the letter
detail: A provider answer of `throttled` (HTTP 429 after the retry at LetterXpress) returns the letter to `approved` and repeats the handover after the provider's wait. Before, the letter ended as failed and had to be created and approved again. Provider authors may return `{ kind: "throttled", retryAfterMs }` from `submit`; the transition `submitting` to `approved` is new.
-->
