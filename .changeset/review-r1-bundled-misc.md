---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Review fixes: an empty `roles` list in a deferred tenant broadcast now fails the write, the plan-fit check counts stock per counted set instead of by position, and the sessions usage probe reports mails only when delivery is mounted.

<!-- kumiko-changes
feature: sessions
type: fix
title: Usage probe answers null mails when delivery is not mounted
detail: `GET /sessions/usage` checks that the delivery feature is mounted, like it does for files, instead of looking for a leftover table. `registerLastActivityProbe` is now `registerSiblingProbes`, since `lastActivityProbeSecret` protects both sibling endpoints. A deferred `ctx.notify` to `{ tenant, roles: [] }` now throws before the write commits. The billing plan-fit check matches stock counts by table and filter, so tiers whose `fit` lists different checks are compared correctly.
-->
