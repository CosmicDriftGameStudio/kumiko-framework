---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
---

`r.defineEvent` takes `compatibleFingerprints`: schema fingerprints of the same version whose stored events still fit. `kumiko schema generate` and `kumiko schema validate` take a change to one of them without a version raise or `--accept-event-schemas`. The delivery event `attempt` declares its fingerprint since 0.429 (only optional fields and new error codes added), so an app bump no longer stops at the event schema gate.

<!-- kumiko-changes
feature: schema-cli
type: fix
title: Event schema change declared compatible by its owner passes the gate
detail: After 0.429 the delivery attempt event gained optional fields and error codes, and every app stopped in `kumiko schema generate` with "event payload schemas changed without a raised event version". The event owner can now list compatible fingerprints in r.defineEvent; delivery does so for `attempt`. The generate output names each event accepted this way.
migration: None. The next `kumiko schema generate` records the new fingerprint in .snapshot.json; commit it.
-->
