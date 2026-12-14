---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
---

A second copy of a feature with a different `toggleable` gate is now a boot error instead of being dropped silently.

<!-- kumiko-changes
feature: audit
type: breaking
title: Mounting audit twice with different `toggleable` options fails at boot
detail: `createAuditFeature({ toggleable })` now counts `toggleable` as part of its dedupe identity. Before, a second copy next to the one from `composeSecurityStack` or `composeOpsStack` collapsed into the first one at boot and the gate you asked for never applied. Now boot throws `Duplicate feature: "audit" mounted twice with different options`, and the message of every duplicate-feature error says to remove one copy or drop it from the stack that adds it, with the feature name filled in.
migration: Mount audit once. Replace the audit feature of the stack with your own copy, for example `composeSecurityStack().filter((feature) => feature.name !== "audit")` plus `createAuditFeature({ toggleable: { default: false } })`.
affects: createAuditFeature, toggleable, composeSecurityStack
-->
