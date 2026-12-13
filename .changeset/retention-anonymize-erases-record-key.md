---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

Retention anonymize and expired blockDelete now also destroy the key of the anonymized row, and `composeAuthStack` passes sessions options through.

<!-- kumiko-changes
feature: data-retention
type: fix
title: retention anonymize destroys the record key of the anonymized row
detail: After the anonymize update the cleanup sweeps the row's blind indexes and, as the last step of the same sub-transaction, erases its own `record:<entity>:<id>` key, so old events of the row no longer yield the personal text. Snapshots of the row are deleted too. User keys (also the one of `personal: "self"`) and tenant keys stay. Only fields that still differ from the target are written, and a failing row no longer stops the tenant run. The replacement value sits under the destroyed key and reads back as `[[erased]]` (only `() => null` survives). Known gap: a row without a pending update, for example a field already empty when the period ends, keeps its key. If a record-keyed field of the row has no `anonymize` function the key stays and `skipped` reports `record_key_field_without_anonymize` for the entity. 
-->

<!-- kumiko-changes
feature: sessions
type: improvement
title: composeAuthStack and composeIdentityStack accept sessions options
detail: `sessions` takes `boolean | SessionsFeatureOptions`, so `composeAuthStack({ sessions: { adminAccess: "systemAdmin" } })` narrows the team session list to SystemAdmin while the own sessions and the account-security screens stay open. `true` and the default behave as before.
-->
