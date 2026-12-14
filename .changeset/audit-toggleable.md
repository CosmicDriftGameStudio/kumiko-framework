---
"@cosmicdrift/kumiko-bundled-features": patch
---

`createAuditFeature` takes the optional `toggleable: { default: boolean }`, like personal-access-tokens. With `{ default: false }` a tenant without the feature sees no audit menu entries or screens, and the audit queries and `mcp-server` refuse it (403 `feature_disabled`).

<!-- kumiko-changes
feature: audit
type: improvement
title: The audit feature can be switched per tier
detail: `createAuditFeature({ toggleable: { default: false } })` tier-gates the audit log and the token access log; a tenant without it sees no audit menu entries, and `mcp-server` refuses it with 403 `feature_disabled`.
migration: None.
-->
