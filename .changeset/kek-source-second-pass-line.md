---
"@cosmicdrift/kumiko-framework": patch
---

The boot no longer logs `source=plaintext-env (ciphertext present and ignored)` for a key it has just unwrapped from the Key Manager itself.

<!-- kumiko-changes
feature: framework
type: fix
title: The KEK source line no longer reports the boot's own decrypt as a plaintext leftover
detail: runProdApp and runWorkerApp resolve the KMS slots twice. The second pass found the value the first pass had unwrapped and logged "source=plaintext-env (ciphertext present and ignored)" right after "source=key-manager", on every start. resolvePlatformKeks now remembers which slots it decrypted into the env it returned and stays silent for those. A plaintext that really sits in the pod env beside a ciphertext is still reported.
-->
