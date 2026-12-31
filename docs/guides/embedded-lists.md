---
status: reference
verified: 2026-12-31
evidence: "samples/recipes/embedded/src/entities/invoice.ts and its tests; packages/types/src/config.ts"
---

# Lists inside a record

Store rows such as invoice lines directly in their record. Kumiko shows them as an editable table and calculates amounts and totals.

Add the field to the `fields` of your entity (your record type) and import `createEmbeddedListField` from `@cosmicdrift/kumiko-framework/engine`:

```ts illustration source="samples/recipes/embedded/src/entities/invoice.ts#lines" {13,14}
lines: createEmbeddedListField(
  {
    product: { type: "reference", entity: "product", required: true },
    unit: { type: "select", options: ["pcs", "hours", "kg"], required: true },
    quantity: { type: "number", required: true },
    unitPrice: { type: "money", required: true },
    amount: { type: "money" },
  },
  {
    required: true,
    minItems: 1,
    maxItems: 5,
    derived: { amount: { op: "multiply", from: ["quantity", "unitPrice"] } },
    totals: ["amount"],
  },
),
```

- `derived` calculates a cell: `amount` is quantity times unit price.
- `totals` adds up a column.
- `minItems` and `maxItems` limit the number of rows.

The server calculates the amounts again on every save, so nobody can send a wrong total. The [complete example](../../samples/recipes/embedded) has the invoice with its form and tests.

## List or own record?

| The row | Use |
| --- | --- |
| belongs to one record and changes only with it, like an invoice line | `createEmbeddedListField` |
| has its own status, history or handlers, like an order that ships in parts | its own [record type](https://docs.kumiko.rocks/en/guides/add-entity/) |

[Aggregates and embedded fields](https://docs.kumiko.rocks/en/concepts/aggregates-and-embeds/) explains the difference in depth.

## Details

<details>
<summary>How calculated cells are checked</summary>

Use `createEmbeddedListField` when rows have no identity, history, or
independent lifecycle. `derived` cells describe values such as
`amount = quantity × unitPrice`; the server recomputes them before validation
and overwrites any client-supplied value. Missing source values leave an
incomplete multiplication unset rather than inventing zero. The client widget
uses the same arithmetic helper for live display, but the server is the
authority on every write.

</details>

<details>
<summary>Fields without an editor are read-only</summary>

An `embedded` field without an embedded-list widget, a `jsonb` field, and a
`multiSelect` field carry objects or arrays. If no dedicated editor exists,
the renderer shows an informational, read-only Banner. It does not fall back
to an editable text input: coercing an object or array to text can turn a value
into `"[object Object]"` or `"a,b"` and overwrite the real data on save.

`embeddedListCells` carries per-cell metadata for the list editor, and
`embeddedListDerived` carries derived-cell definitions. For structural fields
without a dedicated editor, keep the value read-only rather than adding a text
fallback.

</details>
