---
"@cosmicdrift/kumiko-bundled-features": minor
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

<!-- kumiko-changes
feature: cap-overview
type: breaking
title: CapSpec.accentColor and the showLabel prop of CapUsageBar are gone
detail: The cap cards no longer draw an accent, and the usage bar always shows its used and limit text.
migration: Delete accentColor from your CapSpec entries and showLabel where you render CapUsageBar.
affects: CapSpec, CapUsageWithMeta, CapUsageBar
-->

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Order and cancellation open as side panels that say what it costs, when it starts or ends and what happens next
detail: Cancelling takes one confirmation from the panel. BillingPlansResult.firstChargeAtIso names the first charge while a catalog trial defers it.
-->

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: PlanGate and the plan-offer query show which plan a locked feature needs and what it costs
-->
