# List create cap

An `entityList` whose Create button turns off once the tenant has used up its
quota for that entity. The list declares `createCap: "tasks"`; the renderer
reads the `cap-overview:query:caps:usage` row with that `id` and disables Create
when `used >= limit`, with the reason "Limit reached".

## What it shows

- **`taskCap`** - a `CapSpec` whose `usage` counts the entity's rows and whose
  `limit` is fixed at 2 (a real app derives it from the tenant's tier).
- **`createCap`** - one line on the `task-list` screen.
- **Test** - writes two tasks over HTTP and checks that `caps:usage` returns the
  row `tasks` with `used` and `limit` equal. A rename of the query or of the cap
  id breaks it.

## Limits

- The server side is not shown: a write over the limit is only rejected if the
  app enforces the cap itself (a stock-cap guard on the create handler). Pick a
  cap without tolerance; `burstable`, `storage` and `egress` accept writes over it.
- A cap with `showLimit: false` never locks Create: `caps:usage` sends no limit for it.
- Without `usageVisibleTo` on `createCapOverviewFeature`, only admin roles read
  the usage; for other roles the button stays enabled.

## Files

```
src/feature.ts                              entity, CapSpec, entityList with createCap
src/__tests__/feature.integration.test.ts   caps:usage follows the rows
```
