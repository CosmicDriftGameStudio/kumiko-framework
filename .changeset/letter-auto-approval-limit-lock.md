---
"@cosmicdrift/kumiko-bundled-features": patch
---

Letters sent with automatic approval no longer pass the monthly cost limit together when a batch is prepared in parallel.

Preparing a letter now takes a transaction-scoped lock per tenant and month before it reads the budget, so each parallel prepare job sees the letters its siblings approved. Letters that do not fit keep waiting with `preparationIssue` `letter_monthly_limit_not_covered`.

<!-- kumiko-changes
feature: letter-foundation
type: fix
title: Automatic approval respects the monthly limit for parallel batches
detail: The automatic approval after preparation locks the tenant's month before it reads the budget. Before, every letter of a batch saw the same used amount and all were approved even when the limit covered only a few of them.
-->
