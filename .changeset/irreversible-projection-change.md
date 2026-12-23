---
"@cosmicdrift/kumiko-feature-ast": patch
---

`parsePatternChanges` accepts `irreversibleWithoutEntryHandler` on a `multiStreamProjection` again.

<!-- kumiko-changes
feature: feature-ast
type: fix
title: A change set with an irreversible projection is no longer rejected
detail: The parser and the renderer know `irreversibleWithoutEntryHandler` on `r.multiStreamProjection` since 6 November 2026, but the validator for incoming changes did not and rejected every such change as an unknown key. It accepts the declared cases now. No change is needed.
-->
