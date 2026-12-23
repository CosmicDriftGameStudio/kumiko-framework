---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-testing": patch
---

`waitFor` polls early: its default schedule now tries at 10, 30, 70 and 150 ms before the former attempts at 250 ms, 1.25 s and 4.25 s. A wait that used to sleep 250 ms for work that settles within tens of milliseconds returns as soon as the work is done. The total budget of 4.25 s is unchanged.

<!-- kumiko-changes
feature: framework
type: improvement
title: waitFor polls early instead of sleeping 250 ms first
detail: The default delay schedule of `waitFor` is now `[10, 20, 40, 80, 100, 250, 750, 3000]` instead of `[250, 1000, 3000]`. The attempts at 250 ms, 1.25 s and 4.25 s and the total budget stay; the check function runs up to nine times instead of four, so a check with side effects sees more calls. Measured in an app suite: a wait that always needed its second attempt took 76 ms instead of 290 ms on average.
migration: None. A check function that must not run more often can pass its own `delays`.
-->
