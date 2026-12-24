---
"@cosmicdrift/kumiko-framework": patch
---

A failed Key Manager decrypt names the environment variable it was for.

<!-- kumiko-changes
feature: framework
type: fix
title: A failed Key Manager decrypt names its environment variable
detail: At boot and in `kumiko schema apply` the error reads "PLATFORM_KEK_CIPHERTEXT: Key Manager decrypt failed for key …" instead of naming only the key, which several variables share.
migration: None.
-->
