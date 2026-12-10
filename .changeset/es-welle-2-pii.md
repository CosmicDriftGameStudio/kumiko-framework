---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-guards": minor
---

PII wave 2: download tokens take part in export and erasure, text sub-fields of embedded fields must state their plaintext stance, transferable entities reject tenant-keyed personal fields, and the guard runner can run a chosen subset.

<!-- kumiko-changes
feature: user-data-rights-defaults
type: improvement
title: Export download tokens are exported and erased with the user
detail: A default EXT_USER_DATA hook exports the token metadata of the user (times, use count, IP, user agent; never the token hash) and forgets the rows on erasure.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Text sub-fields of embedded fields need allowPlaintext with a reason
detail: Boot rejects a text sub-field of an embedded field without allowPlaintext (pii/embedded-sub-field-without-personal-stance). Plaintext jsonb is never erased by key, so personal values belong in personal text fields.
migration: Add allowPlaintext with a truthful reason to every text sub-field of embedded fields, for example allowPlaintext: "checklist wording, no personal data".
affects: embedded fields with text sub-fields
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Transferable entities reject tenant-keyed personal fields
detail: Boot fails with transfer/tenant-bound-pii for a transferable entity with personal "tenant", whenAbsent "tenant" or tenantOwned, because the handover moves events unchanged and the ciphertext stays tied to the source tenant key.
migration: Use personal "self" or { of } for these fields, or drop transferable from the entity.
affects: transferable entities with tenant-keyed personal fields
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Event subjects ignore erased or encrypted owner values, and triggered jobs survive a forgotten subject
detail: resolveEventSubject treats the erased sentinel and ciphertext in an owner field as absent, like the entity path. triggeredEventOf parses with the relaxed stored schema when a personal field decrypted to the erased sentinel.
-->

<!-- kumiko-changes
feature: guards
type: improvement
title: kumiko-guards guards accepts --only=<name>[,<name>]
detail: Runs just the named guards; an unknown name fails with the list of valid names. restricted-event-store-appenders is now a protected security plugin name.
-->

<!-- kumiko-changes
feature: guards
type: breaking
title: pre-push refuses the push when the kumiko-guards binary cannot be resolved
detail: The worktree branch used to skip an unresolvable guard binary and report green.
migration: Run bun install so node_modules/.bin/kumiko-guards exists.
affects: pre-push hook
-->

<!-- kumiko-changes
feature: crypto-shredding
type: improvement
title: Forgetting a subject also removes its snapshots and re-indexed search documents
detail: forget-subject deletes the snapshots of the streams that reached the subject. The key eraser purges search documents indexed again between forget and key erase; the multi-stream apply context gets an optional searchAdapter for it.
-->
