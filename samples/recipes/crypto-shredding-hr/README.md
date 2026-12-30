# Crypto shredding example for GDPR erasure

Make GDPR forget a key-erase instead of a data-hunt. Fields annotated as PII
are encrypted under a per-subject key (DEK); forgetting the subject erases
that key in the KMS — the ciphertext stays in rows and events but is
unreadable forever, and reads render the `[[erased]]` sentinel.

The recipe ships a mini HR feature: an `employee` entity whose name and email
are the employee's own PII, and an `hr-comment` entity whose body is
encrypted under the key of the employee the comment is _about_ — so a
manager's comment dies with the employee's key, not the manager's.

## What it shows

- **`pii: true` on a field** — encrypted under the subject key of its own
  row (`user:<row.id>`). At rest the column holds a
  `kumiko-pii:v2:<subjectKey>:<ciphertext>` envelope; the API returns
  plaintext as long as the key exists.
- **`userOwned: { ownerField }`** — encrypted under the key of the user
  another field points at. Erasing that user's key makes every row about
  them unreadable, with no per-row cleanup hunt.
- **Plain fields stay queryable** — `department` is not personal data, so it
  remains plaintext, sortable and searchable.
- **`lookupable: true` on an encrypted field** — the framework maintains an
  HMAC blind-index column (`email_bidx`), so equality lookups (login, dedup
  checks) keep working on ciphertext: the query compiler rewrites
  `email = $1` to `(email = $1 OR email_bidx = hmac($1))`. Needs
  `runProdApp({ blindIndexKey })` (a dedicated 32-byte key, NOT the KEK).
  Sorting stays impossible by design — the boot validator rejects
  `sortable` on subject-annotated fields, because sorting reads the
  projection column and that stays ciphertext.
- **`searchable: true` on an encrypted field** (#1610) — substring search
  works: the search consumer decrypts into a derived Meilisearch index, while
  events and projection keep the ciphertext. `search/purge-subject.ts` drops
  those documents when the subject key is erased, so the derived index does
  not outlive the forget. `sensitive: true` + `searchable` still throws —
  those values may never be read back at all.

  Encrypting a field is not a reason to make it unfindable. If a list needs
  ordering over an encrypted name, the way out is a search-driven list rather
  than an alphabetically paginated one — not a plaintext sort column beside
  the encrypted one, which would survive the key erase and quietly undo the
  shredding.
- **Forget = `kms.eraseKey(subject)`** — afterwards detail _and_ list render
  `[[erased]]` for every protected field while the stored ciphertext bytes
  stay untouched.

- **`keyDiesWithRow: true` on an entity** — the opposite direction: once the
  row itself is forgotten, the framework destroys the row's own keys, so its
  old events become unreadable too. `hr-comment` declares it because nothing
  else is encrypted under a comment's id. `employee` must not: the comments
  about an employee share the key `user:<employee id>`. A destroyed key cannot
  be restored, and rows forgotten before the declaration are covered as well.

## Feature composition

```
hr → employee (displayName/email pii) + hr-comment (body userOwned)
```

Requires a KMS adapter: `runProdApp({ kms: createPgKmsAdapter(...) })` in
production, `configurePiiSubjectKms(new InMemoryKmsAdapter())` in tests.
Without one, fields are stored in plaintext and a boot warning is logged.
The `crypto-shredding` bundled feature ships the operator `forget-subject`
command; `user-data-rights` erases user keys automatically after the
deletion grace period.

## Flow

1. Create an employee → the executor creates a subject key on first insert
   and stores `displayName`/`email` as ciphertext.
2. A comment about the employee is encrypted under the _employee's_ key via
   `userOwned: { ownerField: "employeeId" }`.
3. `kms.eraseKey({ kind: "user", userId })` — idempotent, tombstone stays
   for the audit trail.
4. Detail responses (list, too, for `employee`) now show `[[erased]]` for every field the key
   protected; events and rows keep their original (unreadable) bytes.
5. Lookups by email stop matching after the forget: the pipeline nulls the
   blind index immediately (`nullBlindIndexesForSubject`), and every
   projection rebuild recomputes it from the (now undecryptable) ciphertext
   to `NULL`.

## Irreversible operations in jobs

`forget`, hard deletes, `kms.eraseKey` and writes to `readAsInstruction` fields are gated: they run only from a
handler marked `agent: { risk: "high" }`. A job or an event consumer has no handler entry, so it must declare
`irreversibleWithoutEntryHandler` on `r.job` or `r.multiStreamProjection`, or the gate refuses with
`irreversible_operation_without_entry_handler`. The value names why no entry handler exists:
`rebuildable-derived-data` (the data is derived and a rebuild recreates it) or `high-risk-or-cron-pipeline`
(a manually started or cron pipeline that is high-risk by design, like `purge-archived-comments`).
Hooks and routes never inherit the
declaration; they dispatch a `risk: "high"` handler instead.
