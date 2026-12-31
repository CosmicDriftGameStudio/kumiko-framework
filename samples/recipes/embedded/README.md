# Invoice style line items example

<!-- show: src/entities/invoice.ts#lines -->

Keep owned, fixed-shape data with its parent entity instead of giving every
nested value its own aggregate. This recipe covers both a single embedded
object and an embedded list rendered by a declarative `entityEdit` screen.

## What it shows

- **Embedded objects** — `address` and optional `billingAddress` are validated
  sub-schemas stored in the contact row.
- **Embedded lists** — invoice `lines` repeat a fixed row shape without their
  own identity or event stream.
- **Structured cells** — a line uses a reference, select, number, and money
  cell, with `amount` derived from `quantity × unitPrice` and a totals row.
- **Server-authoritative derived cells** — the write schema recomputes
  `derived` values before validation, so a client cannot supply a stale amount;
  the edit view model exposes the definitions as `embeddedListDerived`.
- **Declarative editing** — the `invoice-edit` screen uses
  `createEmbeddedListField`; its renderer receives `embeddedListCells`, so no
  custom screen component is required.

- **Derived head totals** (`src/screens/invoice-receive.screen.ts`): an
  `actionForm` declares `derive` so net, VAT, and gross follow the lines
  (`listSum`); the list requires at least one line (`minItems: 1`), so there
  is no lineless input to cover. The head totals are not laid out; the lines footer shows Net, VAT, and Gross through labelled `totals`
  entries (`{ label, from }`). The handler wraps its schema with
  `withFormDerivations(schema, screen)` (`src/handlers/invoice-receive.write.ts`),
  so totals sent by the client are replaced on the server.
- **Redirect with search params**: after submit, `invoice-receive` redirects to
  `invoice-list` with `searchParams: { "invoice-list.q": "invoiceNumber" }`, so the list opens
  with the number the handler returns in its search box. The receive handler stores nothing in
  this recipe; the search finds invoices saved through `invoice-edit` with that number.

## When to reach for it

Use an embedded field or list when the nested data is created, changed, and
deleted with its parent. Promote a row to its own entity when it needs an
independent status, history, or handler.

## Source

The feature entry point is `src/feature.ts`. The embedded object and invoice
line-item schemas live under `src/entities/`; integration tests cover schema
validation, derived values, totals, references, and the declarative edit
screen.
