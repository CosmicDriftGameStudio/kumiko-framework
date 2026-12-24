---
status: reference
verified: 2026-11-17
---

# Crypto-shredding: the "record" (row) subject

`personal`/`find` annotations bind a PII field to the subject whose
encryption key it shreds under. Most fields belong to a user or a tenant —
but some rows carry PII with no user reference at all: a free-text support
note, a contact-form submission, an anonymous survey answer. For those, the
**row itself** is the subject.

## When to use it

Use the record subject when a field is personal data but there is no
`ownerField` to point at — annotating it `personal: "self"` would be wrong
(that means "this row is a user"), and leaving it plaintext skips Art. 17
erasure entirely. Use `personal: { of: "<field>" }` with a real reference
field whenever a user reference DOES exist; the record subject is for the
remaining case where none does.

## The three subject kinds

| kind | declared via | key format | erase trigger |
|---|---|---|---|
| user | `personal: "self"` / `personal: { of: "<field>" }` | `user:<uuid>` | user-forget |
| tenant | `personal: "tenant"` | `tenant:<uuid>` | tenant-destroy |
| record | `personal: { of: "id" }` | `record:<entity>:<id>` | record-forget |

All three share one ciphertext format
(`kumiko-pii:v2:<subjectKey>:<base64>`) — `record` only adds a new
`subjectKey` namespace, not a new cipher. `record:<entity>:<id>` and
`user:<id>` never collide even when `<id>` is the same uuid: the key is
parsed back on exactly one `:`, so an entity name may not contain one
(`subjectKeyForRecord` throws if it does).

## Declaration

Author-facing, `personal: { of: "id" }` looks identical to any other
owner-reference annotation — `"id"` just happens to be the row's own
primary key instead of a foreign reference. It resolves internally to
`recordOwned: true` (not `userOwned: { ownerField: "id" }`), so downstream
GDPR guards never mistake a record subject for user-forget coverage and
never build an `id = <userId>` search-purge predicate for it.

## Rows without an owner: `whenAbsent: "tenant"`

A field annotated `personal: { of: "<owner>" }` needs a value in the owner
field to pick the user key. When the owner field is nullable, some rows have
none, and with a KMS configured an update, delete or forget of such a row
would fail with `SubjectResolutionError`. Declare the fallback explicitly:

```ts
name: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" })
```

The subject is then resolved in this order: the owner on the row, the owner
the same update sets, the tenant key (`tenant:<tenantId>`). Entity fields have
no plaintext fallback, so `"tenant"` is the only accepted value. Boot fails
for a non-required owner field without `whenAbsent`; make the owner
`required: true` if every row has one. `whenAbsent` on `personal: { of: "id" }`
is rejected, because a row always has an id. `backfill-pii` follows the same
order, but it consults the projection row for the owner before it falls back to
the tenant key.

## Entity name is mandatory at the write path

Resolving a `recordOwned` field needs the row's canonical registry entity
name (`ResolveSubjectOptions.entityName` — the executor's `options.entityName`,
which is also the event's `aggregate_type`). Every write path that encrypts
PII (`encryptPiiFieldValues`, the event-store executor, the PII backfill)
threads this through. Missing it is fail-closed: `resolveSubjectForField`
throws `SubjectResolutionError` rather than falling back to plaintext or a
wrong subject.

## `forget-subject` payload

```json
{ "subject": { "kind": "record", "entity": "recordProbe", "id": "<uuid>" }, "reason": "..." }
```

`entity` must be an identifier-shaped registry entity name (no `:`); `id`
must be a uuid. The handler resolves `entity` against the mounted feature
registry — never straight into SQL — and denies (not 500s) an unregistered
name.

## Tenant gate

A DataProtectionOfficer is tenant-scoped: a record forget is denied unless
the target row's own `tenant_id` matches the actor's tenant
(`recordRowExistsInTenant`), mirroring the existing user/tenant checks.
SystemAdmin bypasses it. Without a mounted `tenant` feature there is no
tenant concept to enforce, so the gate fails open — same rule as the
user-subject branch.

## Retention anonymize also erases the row key

When the retention cleanup anonymizes a row (`anonymize`, or an expired `blockDelete`), it applies the anonymize functions, sweeps the row's blind indexes, deletes its snapshots and, as the last step of the same sub-transaction, erases the row's own `record:<entity>:<id>` key (`whenAbsent: "self"` only for a row without owner), so old events of the row stop being readable too. Keys of kind `user` (also the one `personal: "self"` resolves to), `tenant` and of other rows are never erased. Only fields whose stored value differs from the anonymize target are written, so a field under an already erased key is never written again. A row that fails is logged and retried by the next run; the erase itself is final and is not rolled back with the row. If the commit fails right after the erase, the row's blind indexes and snapshots come back and stay until the row is deleted.

- All record-keyed fields of a row share that key. If one of them has no `anonymize` function (file fields included, old backfill events may still carry them encrypted), the key stays and the run reports `record_key_field_without_anonymize` for the entity.
- The replacement value is stored under the same key, so after the erase it reads back as `[[erased]]`; only `() => null` survives. A pseudonym that must stay readable needs a different storage than a record-keyed field.
- Known gap: the erase hangs on a pending anonymize update. A row whose fields already equal their targets at expiry (for example a field emptied by the user, with `anonymize: () => null`) keeps its key, and so do rows anonymized by an earlier run; the first retention periods only expire in 2036. The KMS adapter has no cheap way to ask whether a key is still alive, so a sweep over such rows would call the key manager for every row on every run.
- `hardDelete` and the tenant destruction erased these keys already.

## Retention gate

A record forget is refused when either the host entity's own
`retention.strategy` (as declared via `createEntity({ retention })`) or, if the
`data-retention` feature is mounted, the **effective** retention policy of the
row's owning tenant (entity default, tenant preset and tenant override, as
resolved by `resolveRetentionPolicyForTenant`) is `blockDelete` — legally
mandated physical retention, e.g. ledger or invoice text (Art. 17(3)(b)). The
command refuses instead of silently anonymizing or proceeding. The owning
tenant is the tenant of the target row, not the acting user's, so a
SystemAdmin forgetting a row in another tenant is held to that tenant's policy.
The check runs after the tenant gate (a retention check ahead of it would leak
a foreign entity's retention posture to a cross-tenant prober) but always
before any key is touched. The entity-declaration part also applies without a
`tenant` or `data-retention` feature: a retention obligation holds in
single-tenant apps too.

This is different from the automated Art.-17 cleanup pipeline
(`user-data-rights/run-forget-cleanup.ts`'s `policyToStrategy`), which maps
`blockDelete` to `anonymize` and proceeds — that pipeline runs the retention
strategy's own remediation; this operator command only ever deletes the row
subject's key outright, so for a `blockDelete` policy it must decline rather
than pick a strategy on the operator's behalf.

This check runs after the tenant gate's `isSystemAdminActor` early-return, so
it applies to SystemAdmin too — a retention obligation is not a permission
that a higher role can waive, so `blockDelete` refuses the request
regardless of actor role.

## Backfilling pre-declaration plaintext (fw#2790)

Declaring a field `personal: { of: "id" }` protects writes **from that point
on**. Any event appended before the declaration still carries the field as
plaintext in `kumiko_events` — the executor appends a row exactly as it
looked at write time (`event-store-executor-write.ts`), and crypto-shredding
has no forward-acting effect on history.

Two ways to close that gap were on the table: a backfill job that
re-encrypts the historical payloads in place, or a documented, permanent
boundary (only stream deletion erases the backlog). The framework already
answers this — `backfillEventPiiEncryption`
(`packages/framework/src/db/queries/backfill-pii.ts`, fw#799) re-encrypts
pre-KMS/pre-declaration plaintext PII in `kumiko_events` in place, per
field, under the owning subject's key, and it is a **generic** pass over
every field with a subject annotation (`collectPiiSubjectFields` /
`resolveSubjectForField`) — it does not special-case which of the three
subject kinds a field carries. Adding the `record` kind in fw#2786 needed
no change to this backfill: it already covers a freshly-declared row-subject
field on any entity that uses the normal event-store-executor lifecycle
(`<entity>.created` / `.updated` / `.deleted` / `.forgotten` / `.restored`).
See `packages/framework/src/event-store/__tests__/backfill-pii.integration.test.ts`,
describe block `"backfillEventPiiEncryption: record subject (kumiko-framework#2786)"`,
for the regression coverage that pins this down (encrypts under
`record:<entity>:<id>`, handles updates, erases a pre-KMS-forgotten row
instead of minting a fresh key, is idempotent).

This is not "rewriting history" in the sense the append-only log guards
against: the backfill changes a field's *representation*
(plaintext → key-gated ciphertext), never what the event *asserts* happened.
Replay stays deterministic — `applyEntityEvent` materializes the same
ciphertext plus its blind-index column, which is why a backfill run must be
followed by a projection rebuild. The framework already has a more invasive
precedent for in-place event mutation (fw#762, the since removed stream-tenant backfill, which renumbered
`version` and rewrote `tenant_id` to merge split streams) —
representation-only re-encryption is the milder case of the same category.
Refusing it in the name of append-only purity would leave stream deletion as
the only Art. 17 remedy for the backlog, which destroys far more of the log
than re-encrypting one field.

**Operator action:** none for the common case. `runProdApp` and `runWorkerApp`
run `runPiiEventBackfill` in the background after start. It re-encrypts the
plaintext events once per annotation state (a fingerprint over all PII-annotated
entity and event fields, kept in `kumiko_pii_backfill_state`), queues the
affected projections in `kumiko_pending_rebuilds` and rebuilds them. That
includes multi-stream projections with their own table, which read the raw event
payloads and would otherwise keep plaintext. A failed multi-stream rebuild stays
queued and does not stop the live consumer. The search index needs no step of its
own: it holds decrypted plaintext by design, and `purgeSearchDocumentsForSubject`
finds its documents at erase time through the rebuilt projection rows. Later boots
only run a cheap catch-up over the newest events. Multiple replicas are
serialized by an advisory lock, and each batch commits on its own, so an
interrupted run resumes where it stopped. Failed events are logged with their
ids and retried on the next boot. Set `KUMIKO_SKIP_PII_BACKFILL=1` to opt out.

Call `backfillEventPiiEncryption(db, registry)` by hand only for what the boot
run deliberately never does: `eraseUnresolvableSubjects: true` (irreversible,
writes the erased sentinel for subjects that stay unresolvable) and
`dryRun: true` to inspect projected counts first.

**Resolved (fw#2801):** `backfillEventPiiEncryption`'s custom-event-catalog
branch and the live `encryptEventPayloadPii` write path both resolve every
declared subject kind through the same `resolveEventSubject`
(`packages/framework/src/crypto/subject-resolver.ts`) — that shared resolver
is what guarantees a field is never encrypted under different subjects
depending on which of the two write paths touched it. `r.defineEvent(...,
{ piiFields })` accepts `{ <field>: { personal: { of: "<field>" } } }` for a
user subject (unchanged), `{ personal: "tenant" }` for the event's own
`tenantId`, and `{ personal: "self" }` for the event's own aggregate stream
(`record:<aggregateType>:<aggregateId>`). A free-text field carried in a
custom domain event under a tenant or record subject is now both
encryptable and backfillable — see
`describe("backfillEventPiiEncryption: catalog subject kinds match live
append (fw#2801)")` in `backfill-pii.integration.test.ts` for the regression
coverage pinning the live/backfill parity down.

A user subject whose owner field the payload schema allows to be null or
undefined must also declare `whenAbsent` (fw#2776): `"tenant"` encrypts those
writes under the envelope tenant key, `"plaintext"` acknowledges that the value
ships unencrypted and cannot be crypto-shredded. Registration rejects the
stance without it, and an owner that is empty at append time with no declared
fallback aborts the write rather than storing plaintext. The matching boot
gate lives in `assertPiiBootInvariants`
(`packages/server-runtime/src/pii-boot-gate.ts`): a mounted feature with a
non-`"none"` event stance and no `kms` adapter aborts `runProdApp`/
`runWorkerApp` unless the operator passes `allowPlaintextPii: "<reason>"`.

## Operator runbook: an Art. 17 request the mentions never found

A row's structured-mention forget hook (#2787, still open) will eventually
reach rows that name a subject through an explicit @-mention. Prose that
names a third party without one ("Meeting mit Sabine M.") is real PII but
invisible to that trigger — the row is still erasable (row-subject
encryption makes that true unconditionally once the entity declares
`personal: { of: "id" }` on the field), it's just never found automatically.
This is the manual path for those requests.

As of this writing `personal: { of: "id" }` is not yet declared on any
production entity — only on test probes (see
`packages/bundled-features/src/crypto-shredding/__tests__/`) — and #2788
tracks making it the default. Nothing below fires until some entity actually
opts a field in; the steps document the mechanism, not a currently-live
production path.

1. **Find the candidate rows.** There is no mention index for prose without
   a mention — the request itself has to name the row. Typical sources: the
   requester's own export/complaint quoting the text, a support ticket that
   references the note, or a tenant operator's full-text search over the
   entity's list screen for the subject's name. Confirm the entity's
   registry name and the row id for each candidate, and confirm the field
   in question is actually declared `personal: { of: "id" }` — if it isn't,
   this command has nothing to shred and the plaintext is still in the
   projection.
2. **Check the host entity's retention strategy first.** If it declares
   `retention.strategy: "blockDelete"` (see above), stop — this command will
   refuse it. `blockDelete` means the row is under a legal retention
   obligation; the remedy is that entity's normal retention/anonymize path
   (the same one the automated Art.-17 cleanup uses), not a forced row
   erase. Escalate to whoever owns that entity's retention policy instead
   of retrying.
3. **Otherwise, dispatch the forget.** As DataProtectionOfficer or
   SystemAdmin, call `crypto-shredding:write:forget-subject` with
   `{ subject: { kind: "record", entity, id }, reason }` per row. `reason`
   is free text (min. 10 chars) and becomes part of the permanent audit
   trail — name the request it answers, not just "GDPR". The actor
   (`forgottenBy`) is taken from the authenticated session
   (`event.user.id`), never from the request payload
   (`forgetSubjectSchema` only accepts `{ subject, reason }`) — the audit
   event cannot be forged to attribute the erase to someone else.
4. **Verify.** Re-read the row's projection: the shredded field now renders
   the `[[erased]]` sentinel. The raw event-store ciphertext for that
   aggregate is unreadable forever, but was written before the shred and
   stays in `kumiko_events` in that (now-erased) form — there is no
   retroactive rewrite of the event log (tracked separately: #2790 covers
   entities whose plaintext PII predates a row-subject declaration
   entirely, which is a different gap; see "Backfilling pre-declaration
   plaintext" above for how that gap is closed).
5. **Keep the paper trail.** The `subject-forgotten` (or, if refused,
   `forget-denied`) audit event is the system's proof; log the external
   request (ticket/authority reference) against the same `subjectKey`
   outside the system per your own Art. 17 record-keeping duty.

## Forgetting the row with its subject: `forgetWithSubject`

Some rows exist only for their subject: an email subscriber, a share recipient, a contact link. An entity opts in with `forgetWithSubject: true`, and `crypto-shredding:write:forget-subject` then forgets the entity's own row together with the subject's keys. A `record:<entity>:<id>` subject names exactly that row. A `user:<id>` subject names the row with `id = <id>` when the entity has a `personal: "self"` field.

The row goes through the executor's `forget`, so the forgotten event, child projections and the stream close happen like any forget. A tenant's `blockDelete` retention keeps the row, and the key erase still shreds its PII. Boot rejects `forgetWithSubject` on an entity without a `personal: "self"` or record-keyed field, and on one with `retention.strategy: "blockDelete"`. The key is erased only after the forget's transaction commits, by the consumer `crypto-shredding:projection:subject-key-eraser`.

```ts illustration
const subscriberEntity = createEntity({
  forgetWithSubject: true,
  fields: { email: createTextField({ personal: "self", find: "exact", format: "email" }) },
});
```

## Destroying the key with its row: `keyDiesWithRow`

The opposite direction: the row is forgotten first, for example by a purge, a user-data hook or the emptied trash, and its key should follow. By default it does not, and the row's old events stay decryptable. An entity opts in with `keyDiesWithRow: true`; the consumer `system:consumer:forgotten-keys` then destroys the row's keys (`user:<id>` and, for record-keyed fields, `record:<entity>:<id>`) and its snapshots shortly after the forget has committed. `user:<id>` always goes, because mail about the row that names it as `recipientId` stores the shortened address and a kept mail text under that key. It reads the event log from the start, so rows of the entity forgotten earlier are covered as well. In the framework `waitlistEntry`, `helpdesk-request`, `helpdesk-reply`, `document-draft`, `signature-signer`, `tenant-invitation` and `fileRef` declare it.

Declare it only when nothing that has to outlive the row is encrypted under its id, because a destroyed key cannot be restored. A contact whose tickets use `personal: { of: "contactId" }` must not declare it: the tickets share `user:<contact id>` and would become unreadable while they are still in use. Boot rejects that case when `contactId` is a `reference` to the contact, and it also rejects the declaration on an entity without a key of its own and on one with `retention.strategy: "blockDelete"`. It cannot see a plain text id, a personal event field or an own encryption call that uses the row's id; check those yourself. A tenant's own `blockDelete` retention override is not seen either.

```ts illustration
const visitorPassEntity = createEntity({
  keyDiesWithRow: true,
  fields: { visitorName: createTextField({ personal: "self", find: "none" }) },
});
```
