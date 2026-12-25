---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

`seeds.releaseProbeFromEnv` seeds the account a post-deploy check signs in with.

<!-- kumiko-changes
feature: framework
type: improvement
title: Seed an account for post-deploy checks
detail: runProdApp takes seeds.releaseProbeFromEnv with a tenant (with id) and roles. With KUMIKO_RELEASE_PROBE_EMAIL and KUMIKO_RELEASE_PROBE_PASSWORD (at least 32 characters) set, the boot creates that verified account without global roles; a changed password replaces the stored one and ends the old sessions. Nothing happens while both are unset, and a seed that fails is logged without stopping the app.
-->
