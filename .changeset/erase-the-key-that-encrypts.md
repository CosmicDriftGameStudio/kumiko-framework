---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
---

Forgotten waitlist entries, helpdesk requests and replies, document drafts, signers, tenant invitations and files now become unreadable in the event log as well. Until now their erasure removed the row but could leave the row's own keys usable, so names, email addresses, draft texts and file names could still be decrypted from old events. The framework now destroys these keys itself, shortly after each forget, and catches up on the rows of these entities that were forgotten earlier in every tenant. Fields that belong to another person's or a tenant's key, such as the text of a request sent by a signed-in user, still become unreadable only when that person or tenant is forgotten. All other entities keep their keys as before, unless they declare the new `keyDiesWithRow: true`.

<!-- kumiko-changes
feature: framework
type: fix
title: A forgotten row can no longer be decrypted from the event log when its entity declares `keyDiesWithRow`
detail: An entity declares `keyDiesWithRow: true` when nothing that has to outlive a row is encrypted under its keys (`user:<id>` and `record:<entity>:<id>`). The new event consumer `system:consumer:forgotten-keys` reads the stored `<entity>.forgotten` events and destroys both keys and the row's snapshots. `user:<id>` goes for every declared entity, so for mail about the row (`recipientId` is the row's id, as in the helpdesk) the shortened address in the delivery log and a kept mail text become unreadable too. Declared are `waitlistEntry`, `helpdesk-request`, `helpdesk-reply`, `document-draft`, `signature-signer`, `tenant-invitation` and `fileRef` (the file name of a stored file). Every other entity keeps its keys after a forget, because rows of other entities can be encrypted under the same `user:<id>` and a destroyed key cannot be restored. Boot rejects the declaration on an entity without a key of its own, together with `retention.strategy: "blockDelete"`, and when a `personal: { of: "<field>" }` field anywhere in the app points through a `reference` at the entity. The consumer runs shortly after the forget is committed, not in the same transaction, so a forget that is rolled back never costs a key, and an unreachable key service delays the erasure instead of losing it; a waitlist purge no longer fails because of it. It starts at the beginning of the event log and so catches up on earlier erasures of all tenants, disabled ones included. If the row's stream goes on after the forgotten event, its keys stay; if another tenant has a living row with the same id, the keys both rows share stay until that row is forgotten as well (for good, if its entity does not declare `keyDiesWithRow`). A warning names the ids in both cases. Without a mounted key service it does nothing. `eventDispatcher.systemConsumers.forgottenKeys: false` turns it off. The operator list of event consumers and `kumiko consumer list` show it, so a stuck one is visible. In test stacks it is off unless `systemHooks` contains `"forgotten-keys"`. `@cosmicdrift/kumiko-framework/crypto` additionally exports `ownKeyFields`, `distinctSubjects` and `KeyNotFoundError`, and `deleteSnapshotsOfAggregate` also accepts a `TenantDb`; one in tenant mode must belong to the stream's tenant, one in system mode may name any tenant.
migration: Nothing to change. To cover an entity of your own, first check that no text column, event field or encryption call of your app uses the row's id as its subject, then add `keyDiesWithRow: true`; that also destroys the keys of rows of this entity forgotten in the past. The destroyed keys cannot be restored. On the first start the consumer reads the whole event log once; until it has caught up, event retention does not prune. Event log backups and key backups taken before still allow decryption until they expire.
-->

<!-- kumiko-changes
feature: signature
type: fix
title: Anonymized signers can no longer be decrypted from the event log
detail: Anonymizing a signer (forgetting a person whose contract is kept and the daily `erase-unfinished-signers` job) destroyed the record key instead of the key that encrypts name, email and request data, so the old events stayed readable. It now destroys the right key and the signer's snapshots after every signer of the run was erased. An anonymized signer still appears as "anonymized" in the signer list. The daily job also failed whenever a key service was mounted, because it did not declare that it destroys keys; it runs again and finishes signers whose key an interrupted run left behind. The new job `signature:job:erase-keys-of-forgotten-signers` repairs signers anonymized earlier per tenant and logs only a count.
migration: The job starts by itself once, on the next start, for every active tenant and the system tenant. A run that fails, for example because the key service is down, does not come back by itself: dispatch the job once by hand. If a pod of the old version is still running during the rollout, it can anonymize one more row the old way after the job has run: dispatch the job once by hand when the rollout is done. After re-enabling a disabled tenant, dispatch it once for that tenant.
-->

<!-- kumiko-changes
feature: signature
type: fix
title: Deleting the account of a person who signed with a drawing works again
detail: With a mounted key service the user-data delete hook looked up the signature image by its encrypted id, so the database refused the query and the whole deletion of the person failed on every run. The hook now decrypts the id first, and the drawn image is deleted together with the signer's data. If an earlier run already destroyed the key, the image can no longer be found: the run continues and a warning names the signer.
migration: Nothing to change. Deletions that failed for this reason go through on the next cleanup run.
-->

<!-- kumiko-changes
feature: user-data-rights-defaults
type: fix
title: The address of a forgotten person can no longer be decrypted from their pseudonymized tenant invitations
detail: Pseudonymizing an invitation left the key that encrypts the invited address, so it stayed readable in the old events. The key and the invitation's snapshots are now destroyed once every invitation of the run is erased. Forgetting the person who sent an invitation leaves the invited address alone. A pseudonymized invitation still shows `forgotten-<id>@anonymized.invalid` in the invitation list, the team list and on the invitation page, can still be withdrawn, and inviting the same address again creates a new invitation. A run that was rolled back after a key was already gone can be repeated; where a second invitation of the same tenant is in that state, its row is removed instead of pseudonymized. The new job `user-data-rights-defaults:job:erase-keys-of-forgotten-invitations` repairs invitations pseudonymized earlier per tenant and logs only a count. Without the tenant feature it does nothing.
migration: The job starts by itself once, on the next start, for every active tenant and the system tenant. A run that fails, for example because the key service is down, does not come back by itself: dispatch the job once by hand. If a pod of the old version is still running during the rollout, it can anonymize one more row the old way after the job has run: dispatch the job once by hand when the rollout is done. After re-enabling a disabled tenant, dispatch it once for that tenant.
-->

<!-- kumiko-changes
feature: helpdesk
type: fix
title: A forget that fails halfway no longer destroys keys of helpdesk requests that are kept
detail: The keys of requests and replies were destroyed one by one while the run was still going, so a failure in a later step rolled the rows back but left them unreadable. They now fall only after the forget is committed.
migration: None.
-->
