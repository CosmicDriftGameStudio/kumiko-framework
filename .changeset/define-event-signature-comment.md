---
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-framework": patch
---

The defineEvent pattern comment names the required piiFields option.

<!-- kumiko-changes
feature: framework
type: fix
title: The defineEvent pattern comment shows piiFields as required
detail: The comment on DefineEventPattern showed `r.defineEvent(name, schema, options?)`, but the options with `piiFields` are required. The api-docs sample no longer promises signed and retried webhook deliveries it does not send.
-->
