---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-guards": minor
"@cosmicdrift/kumiko-types": minor
---

PII lifecycle gaps closed: tenant destroy also erases self and record subject keys, forget-subject nulls blind indexes after the key erase, download-token IPs are owner-keyed, my-audit-log only shows payloads of active tenants, and boot rejects PII shapes that cannot be erased or migrated safely.

<!-- kumiko-changes
feature: tenant-lifecycle
type: fix
title: Tenant destruction erases the self and record subject keys of the tenant's rows
detail: The subject-key stage now also collects user:<id> keys of self-keyed rows and record:<entity>:<id> keys of the tenant's entities from kumiko_events, besides the tenant key and the members' keys that no other live tenant still holds.
-->

<!-- kumiko-changes
feature: crypto-shredding
type: fix
title: forget-subject nulls blind indexes after the key erase
detail: The subject-key-eraser consumer nulls the blind index columns of the forgotten subject right after eraseKey, so no lookup hash outlives the key.
-->

<!-- kumiko-changes
feature: user-data-rights
type: breaking
title: Export download tokens record their owner, and my-audit-log hides payloads of former tenants
detail: read_export_download_tokens gets a nullable ownerUserId column; lastUsedFromIp and lastUsedUserAgent are personal fields keyed by it and no longer findable. my-audit-log returns the full payload only for tenants where the user is an active member; for former tenants it keeps type and time and returns null for payload, aggregateId and version.
migration: Add the nullable ownerUserId column to read_export_download_tokens in the app migration. Old download events keep their plaintext IP until the app's PII backfill runs. Callers of my-audit-log handle null payload, aggregateId and version.
affects: read_export_download_tokens, my-audit-log
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Boot rejects personal embedded fields, unreasoned embedded text sub-fields, mistyped keepFor and renames of PII event fields
detail: personal on an embedded field is a boot error. A text sub-field of an embedded field needs allowPlaintext with a reason. A retention keepFor that does not parse is a boot error instead of a warning. A declarative event migration that renames a field listed in piiFields is a boot error, because the AAD of the ciphertext contains the field name. The PII name hints also cover ip, ipaddress and useragent.
migration: Remove personal from embedded fields and set allowPlaintext: "<reason>" on their text sub-fields (or move the data to a personal entity field). Fix keepFor typos. Add a new field and a copy migration instead of renaming a PII field.
affects: embedded, allowPlaintext, keepFor, piiFields, eventMigrations
-->

<!-- kumiko-changes
feature: types
type: improvement
title: Embedded sub-fields accept allowPlaintext
detail: EmbeddedSubFieldBase.allowPlaintext holds the reason a text sub-field stays unencrypted.
-->

<!-- kumiko-changes
feature: guards
type: improvement
title: guard-raw-sql sees tagged-template writes and scans seeds, guard-direct-entity-writes scans seeds
detail: A write verb inside a tagged template on a raw runner (raw`UPDATE ...`) counts as raw SQL, also with the verb on the next line; reads and untagged template strings do not. seeds/ is scanned by both guards even when the manifest does not list it as a source root.
-->
