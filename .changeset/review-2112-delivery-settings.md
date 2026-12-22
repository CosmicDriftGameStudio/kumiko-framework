---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Delivery settings: a substitute without one of the notification's `recipientRoles` gets no copy,
sender names with look-alike or invisible characters are refused when saved and ignored at send time, an
active hold never drops off the list, and the address history no longer claims a 90-day period.

`delivery:query:opted-in-user-ids` takes `explicitOptInOnly`. For a notification with a catalog
entry the query lists everyone whose effective setting is on, including by team default or standard.
The delivery index no longer exports `deleteExpiredProofs`, `proofContentSchema`,
`sealProofContent`, `storeProof`, `senderIssue`, `SUBSTITUTE_NAMES_DATA_KEY`, `ProofContent`,
`StoreProofInput` and `TenantSender`.

<!-- kumiko-changes
feature: delivery
type: fix
title: Substitutes, sender names, holds and opt-in query
detail: Substitute copies respect recipientRoles. Sender names may not hold control, format or line separator characters (the emoji joiner excepted) or look-alikes of @; the name is kept as typed. delivery:query:holds lists all active holds plus the 200 latest released ones. delivery:query:opted-in-user-ids accepts explicitOptInOnly. The proof and sender internals are no longer exported from the delivery index.
migration: A job that needs explicit consent (ordered digest, advertising) passes explicitOptInOnly true to delivery:query:opted-in-user-ids. Without it a notification with a catalog entry also lists members who never chose anything.
-->

<!-- kumiko-changes
feature: delivery
type: breaking
title: Internal proof and sender helpers left the delivery index
detail: `deleteExpiredProofs`, `proofContentSchema`, `sealProofContent`, `storeProof`, `senderIssue`, `SUBSTITUTE_NAMES_DATA_KEY`, `ProofContent`, `StoreProofInput` and `TenantSender` are no longer exported.
migration: Remove imports of these names; they have no replacement. Proofs are written by delivery itself, `openProofContent` stays for reading.
affects: deleteExpiredProofs, proofContentSchema, sealProofContent, storeProof, senderIssue, SUBSTITUTE_NAMES_DATA_KEY, ProofContent, StoreProofInput, TenantSender
-->
