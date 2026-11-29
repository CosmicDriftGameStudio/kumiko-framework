---
"@cosmicdrift/kumiko-bundled-features": patch
---

The LetterXpress provider shares one request budget across all pods and tenants when the rate-limiting feature is present.

<!-- kumiko-changes
feature: letter-provider-letterxpress
type: improvement
title: LetterXpress requests share one account-wide budget
detail: The provider checks the Redis token bucket "letterxpress:account" (100 requests per 60 s, below the account limit of 120) before every request. A refused submit returns `throttled` and the letter is handed over again later; a refused status or lookup stops the poll run early and the letters stay for the next run. `LetterProviderContext.rateLimit` carries the resolver; without the rate-limiting feature only the provider's own 429 handling applies, as before. `LetterProviderBudgetExhaustedError` is exported from letter-foundation for provider authors.
-->
