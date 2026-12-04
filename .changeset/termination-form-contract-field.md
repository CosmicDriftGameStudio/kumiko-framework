---
"@cosmicdrift/kumiko-bundled-features": patch
---

The public termination form gets an optional contract field, clearer reason and end-of-period wording, and the receipt for an ordinary termination names the contract end date. Every page root carries `data-kumiko-page-step` so a wrapping layout can tell form, review and result apart.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Termination form: contract field, end-of-period wording, contract end in the receipt, page-step attribute
detail: The form takes an optional contract reference (max 200, shown on the review page and in the operator mail, never in the receipt). The reason hint reads "only needed for an extraordinary termination". The receipt of a matched ordinary termination lists the contract end (end of the running billing period); unmatched and ambiguous receipts stay identical apart from that row and the revoke link. The page root gets data-kumiko-page-step (form, review, result, rate-limited, revoke-confirm, revoke-result).
-->
