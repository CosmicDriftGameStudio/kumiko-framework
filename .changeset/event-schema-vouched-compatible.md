---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
---

`r.defineEvent` takes `compatibleFingerprints: { from, to }`: stored events written under one of the `from` schema fingerprints still fit the schema with fingerprint `to`, same version. `kumiko schema generate` and `kumiko schema validate` take exactly that change without a version raise or `--accept-event-schemas`; a snapshot that records any other fingerprint still stops. The delivery event `attempt` declares the change from 0.429 (only optional fields and new error codes added), so an app bump no longer stops at the event schema gate.

<!-- kumiko-changes
feature: framework
type: fix
title: Event schema change declared compatible by its owner passes the gate
detail: After 0.429 the delivery attempt event gained optional fields and error codes, and every app stopped in `kumiko schema generate` with "event payload schemas changed without a raised event version". The event owner can now declare a compatible change (`{ from, to }`) in r.defineEvent; delivery does so for `attempt`. The generate output names each event accepted this way.
migration: None. The next `kumiko schema generate` records the new fingerprint in .snapshot.json; commit it.
-->
