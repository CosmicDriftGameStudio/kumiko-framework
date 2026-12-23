---
"@cosmicdrift/kumiko-bundled-features": patch
---

The letter simulator can answer a price request or a lookup with an error.

<!-- kumiko-changes
feature: letter-provider-inmemory
type: improvement
title: The letter simulator can fail a price request or a lookup
detail: `letterSimulator.setScenario({ quoteError })` makes every `quote` throw that error, `lookupError` does the same for `findByReference`. A test can show how an app behaves when the print provider is busy without replacing methods of the simulator.
migration: None, additive.
-->
