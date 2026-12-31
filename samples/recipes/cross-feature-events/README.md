# Domain events between features example

<!-- show: src/feature.ts#define-event -->
<!-- show: src/reactions.ts#record-order-placed -->

One feature writes an order and publishes a domain event. A second feature
reacts to it without importing any code of the first.

| File                                   | Feature          | Does                                         |
| -------------------------------------- | ---------------- | -------------------------------------------- |
| [`src/feature.ts`](src/feature.ts)     | `orders`         | saves the order and publishes `order-placed` |
| [`src/reactions.ts`](src/reactions.ts) | `orderReactions` | consumes the event: projections and a job    |

The reacting feature declares `r.requires({ features: ["orders"] })` and
subscribes to the event by its full name,
`orders:event:order-placed`. Because it does not import the event
definition, it states the payload fields it needs in its own zod schema and
parses the payload with it. TypeScript does not check the two against each
other, the integration test does.

## What the sample shows

Four building blocks:

- **`r.defineEvent("name", zodSchema, { piiFields })`** declares the name
  and payload. It returns the event definition with the qualified name
  (`orders:event:order-placed`) as `.name`.

- **`emitEvent(ctx, orderPlaced, { aggregateId, aggregateType, payload, expectedVersion })`**
  appends the event to the aggregate's stream in the same transaction as the
  write and checks the payload type at compile time. `ctx.events.append` is
  the untyped form; pass `orderPlaced.name` as its `type`.

- **`r.multiStreamProjection({ name, apply })`** declares a consumer.
  The event dispatcher walks the `events` table via cursor and
  delivers **at-least-once** in event-ID order. `table` can be omitted
  — the MSP then becomes a pure side effect (send mail, webhook,
  external system). With `table`, the apply materializes a persistent
  read model.

- **`r.job({ name, trigger: { on, catchUp: true }, handler })`**
  runs a job per stored event. Another feature passes the full event name
  as `on`. With `catchUp` the job owns its own
  consumer cursor (`job:<jobQn>`) that starts at the beginning of the
  event store, so a job added to a running app also processes the
  events from before its deploy. Each event enqueues at most one run.
  Without `catchUp` a job only sees events appended after it went live.

## Flow

```
HTTP → writeHandler
         ↓ TX begin
         orderExecutor.create(...)     ← business row + auto-event (order.created, v1)
         emitEvent(ctx, orderPlaced)     ← domain event (orders:event:order-placed, v2)
         ↓ TX commit
         (async, post-commit)
         event-dispatcher runOnce
         ↓ per-consumer cursor advance
         orderReactions: MSP apply → capture side effect
```

## Test

The integration test pins three guarantees:

1. **TX atomicity** — after commit the event row sits in the `events`
   table on the aggregate stream.
2. **MSP delivery** — `runOnce()` delivers the event to the handler
   with the correct `tenantId` + payload.
3. **Rollback safety** — when the write fails, neither the business
   row nor the event row nor the MSP side effect exists.

```bash
bun kumiko test integration samples/recipes/cross-feature-events
```

4. **Catch-up job** — `catch-up-job.integration.test.ts` places orders
   before the first dispatcher pass and checks that the `catchUp` job
   invoices each of them exactly once.
