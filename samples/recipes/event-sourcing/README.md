# Event sourcing projections in TypeScript

Production-pattern sample that shows the event sourcing building blocks
of Kumiko in one feature. Use it as a reference.

## What the sample shows

| API                                                                                | Purpose                                                                                                             |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `r.defineEvent(name, schema, { version, migrations })`                             | Event schema with version number + upcaster chain                                                                   |
| `ctx.events.append({ aggregateId, aggregateType, type, payload })`                 | Domain event on aggregate stream                                                                                    |
| `r.projection(...)`                                                                | Single-stream read model, inline in the write TX                                                                    |
| `insertProjectedEntityRow` / `patchProjectedEntityRow`                             | Typed row writes into an entity table from a domain event (cross-stream rows: rowIdOf via r.extendEntityProjection) |
| `r.multiStreamProjection(...)`                                                     | Cross-aggregate read model, async via dispatcher                                                                    |
| `ctx.events.load(id, { asOf })`                                                    | Live aggregation with point-in-time                                                                                 |
| `ctx.events.archive(id, { aggregateType, expectedVersion \| blindArchiveReason })` | Archive a stream (Marten `ArchiveStream`); handler needs `escapeHatch` grant `streamArchive`                        |
| `ctx.dispatch.queryProjection(name)`                                               | Tenant-scoped read-model query                                                                                      |

## Domain

Invoices flow through `draft` → `approved` → `paid` → (optional)
`archived`. Two read models:

- **`invoice-detail`** (single-stream, inline): one row per invoice,
  reacts to `created`, `approved`, `paid`.
- **`customer-revenue`** (multi-stream, async): one row per `customerId`,
  sums up paid invoices.

The customer name is personal data and stored encrypted, so two writes of the
same name differ. That is why the read models group by `customerId`.

The `approved` event is at schema version 2 — v1 stored `amount` as a
string, v2 uses `amountCents` as an integer. The migration shows how
old events are transparently upcast on read.

## Who may write what

`approve`, `pay`, `acknowledge` and `archive` take only the invoice `id`
(`approve` also the two optional header values). Each loads the invoice
through the tenant-scoped executor first, so another tenant's invoice is
"not found". The amount comes from the stored invoice and the approver from
the signed-in user. `approve` and `pay` read the stream with
`fetchForWriting`, reject a repeat and pass `expectedVersion`.
`acknowledge` appends with `blindAppendReason`: no earlier event decides
whether it is allowed, and a repeat is harmless.

## Flow

```
HTTP POST /api/write { type: "showcase:write:invoice:create", ... }
         ↓
  writeHandler("invoice:create")
         ↓ TX begin
         invoiceExecutor.create(...)            ← auto event: showcaseInvoice.created
         r.projection("invoice-detail")         ← inline, writes detail row
         ↓ TX commit

HTTP POST /api/write { type: "showcase:write:invoice:approve", ... }
         ↓
  writeHandler("invoice:approve")
         ↓ TX begin
         ctx.events.append({ type: "showcase:event:invoice-approved", ... })
         r.projection("invoice-detail")         ← updates status = "approved"
         ↓ TX commit
         (async)
         eventDispatcher.runOnce()
         ↓
         r.multiStreamProjection("customer-revenue")  ← skips (only on paid)
```

## Test

```bash
bun kumiko test integration samples/recipes/event-sourcing
```

The integration tests cover, among others:

1. Walk-through `create → approve → pay` with the inline projection
2. Async MSP accumulates across paid invoices, separately per tenant
3. Another tenant's invoice is not found; amount and approver cannot be set by the caller
4. A second approval or payment is rejected
5. `asOf` returns the state before payment
6. v1 event on disk reaches the reducer as v2 (upcaster)
7. `archiveStream` hides events from `loadAggregate`; ops bypass via `{ includeArchived }`
