---
"@cosmicdrift/kumiko-bundled-features": patch
---

A withdrawal on the public termination page no longer shows or sends a termination kind: the form hides kind, earliest-date sentence and reason while "withdrawal" is checked, the server drops both for a withdrawal, and the review page and the receipt mail leave the kind out.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Withdrawal declarations carry no termination kind
detail: On `/legal/kuendigen` and `/legal/cancel`, choosing "withdrawal" (or opening with `?type=withdrawal`) hides "Art der Kündigung", the end-of-billing-period sentence and the reason through CSS `:has`, without JavaScript. The server ignores `terminationKind` and `reason` of a withdrawal (stored as the placeholder "ordinary" with no reason), the review page omits the kind and reason rows, and the receipt and operator mails no longer list a termination kind for a withdrawal.
-->
