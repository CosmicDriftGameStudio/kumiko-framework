---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

The LetterXpress provider shares one request budget across all pods and tenants when the rate-limiting feature is present.

<!-- kumiko-changes
feature: letter-provider-letterxpress
type: improvement
title: LetterXpress requests share one account-wide budget
detail: The provider checks the Redis token bucket "letterxpress:account" (100 requests per 60 s, below the account limit of 120) before every request. `cancel` and the status read inside it are counted against the bucket but never refused by it, so a safety action is not blocked by a spent budget while a burst of cancels still shrinks the budget of everything else; the `cancel` handler of letter-foundation is limited to 30 calls per minute per tenant. `RateLimitResolver` gains an optional `charge` that deducts without refusing. A refused submit returns `throttled` and the letter is handed over again later; a refused status or lookup stops that poll group and the letters stay for the next run, while groups that need no provider (stuck handovers, approved letters) still run. A counter that cannot be reached counts as a spent budget, never as an unknown handover. A price request refused by the budget answers with the retryable domain error `letter_provider_busy` instead of a 500. `LetterProviderContext.rateLimit` carries the resolver; without the rate-limiting feature only the provider's own 429 handling applies, as before. `LetterProviderBudgetExhaustedError` is exported from letter-foundation for provider authors.
-->
