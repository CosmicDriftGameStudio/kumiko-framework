---
"@cosmicdrift/kumiko-bundled-features": patch
---

The termination integration tests share one test stack helper instead of a copied setup.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Shared termination test stack
detail: Test-only. The contract-termination and preselect integration tests build their stack through one helper, so the setup is not duplicated.
-->
