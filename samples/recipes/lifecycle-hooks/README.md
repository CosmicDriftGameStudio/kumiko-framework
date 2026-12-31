# Lifecycle hooks

<!-- show: src/feature.ts#validation-hooks -->

Attach behaviour to the five entity lifecycle moments: validation
(reject bad input), preSave (derive fields or reject the write), postSave (log every change), preDelete (block delete
when an invariant says no), postDelete (log after commit). This recipe
ships an `article` entity with hooks at each phase.

Hooks are how a feature inserts cross-cutting logic without the handler
body knowing about it. They run in the same transaction as the write
unless explicitly opted out, so a thrown hook rolls the whole change
back.

## What it shows

- **`r.hook({ type: "validation", target: handlerRef, handler })`** — runs before the
  handler body executes. Returns either `null` (pass) or an array of
  `{ field, error }` objects (fail). Used here to reject titles
  containing the word "spam" and titles longer than 200 characters.
- **`r.hook({ type: "preSave", target: [createRef, updateRef], handler })`** — runs inside the write before ownership checks and may return derived fields. Throwing a KumikoError (here `UnprocessableError("published_article_needs_content")` with `details.fields`) rejects the write with exactly that error, and no event is written; any other throw surfaces as `presave_hook_failed`. For `r.crud` entities the target is the handler name, for example `"article:create"`.
- **`r.hook({ type: "postSave", target: { allOf: entityRef }, handler })`** — fires after every
  successful save (create or update) in the same transaction.
  `result.isNew` distinguishes create from update; `result.changes`
  carries the changed fields only.
- **`r.hook({ type: "preDelete", target: { allOf: entityRef }, handler })`** — fires inside the
  delete transaction. Throws on invariant violations (here: "published
  articles cannot be deleted") to roll the delete back. The handler
  receives the full row snapshot — no extra load needed.
- **`r.hook({ type: "postDelete", target: { allOf: entityRef }, handler })`** — fires after commit.
  External side effects (logs, notifications) belong here because
  failures cannot roll the delete back.
- **`ctx.lifecycle.afterRollback(fn)`** — the counterpart of `ctx.lifecycle.afterCommit`: runs `fn` when
  the handler transaction (or the enclosing savepoint of a nested `ctx.dispatch.write`) does not commit.
  Use it to give back something reserved outside the transaction, like the slot in
  `article:reserve-slot`. A failed COMMIT triggers it too, so write the callback idempotent.

## When to reach for it

You want logic that runs alongside writes — auditing, notification
emails, denormalised counter updates — without modifying the handler
body. The split between in-transaction and after-commit phases lets you
pick the right rollback semantics for each side effect.

## Source

The whole feature lives in `src/feature.ts` (~100 lines). Integration
tests exercise each of the five hook phases plus the rollback path on
preDelete violation.

```bash
bun kumiko test integration samples/lifecycle-hooks
```
