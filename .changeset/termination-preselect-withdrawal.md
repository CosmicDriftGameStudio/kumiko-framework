---
"@cosmicdrift/kumiko-bundled-features": patch
---

The public termination page preselects the declaration type with `?type=withdrawal` (or `termination`), so an app can link a § 356a withdrawal button straight to it.

<!-- kumiko-changes
feature: billing-foundation
type: improvement
title: Termination page opens with the withdrawal preselected
detail: `/legal/kuendigen?type=withdrawal` (de) and `/legal/cancel?type=withdrawal` (en) check "withdrawal" and show the heading "Vertrag widerrufen" / "Withdraw from your contract"; `?type=termination`, no parameter or an unknown value keep today's form. The new `terminationPagePath(locale, { declarationType, paths })` builds the link.
-->
