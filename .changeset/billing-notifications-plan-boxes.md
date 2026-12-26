---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Billing shows three boxes (plan, usage, plans side by side) and one leading button. The notification settings open with a card that says whether alarms arrive. Mail bodies can mark a paragraph with `data-tone="danger"`.

Existing options: a plan catalog could only give one sentence about the end of a plan; the optional `endedEffects` lists what stays, stops and changes, which cannot be split out of a sentence.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Billing in three boxes, with an optional list of what changes after a cancellation
detail: Return endedEffects from the plan catalog to show the list in the cancel dialog.
-->
