# Screens Nav

Register screens and navigation.

## What it shows

- `r.screen` + `r.nav` with cross-feature parents
- How the admin shell discovers the tree
- A navigate row action with `filter` opens a list already narrowed by one facet (`{ field, value }` or `{ field, valueField }`); a notification target carries the same `filter`
- `home: true` on a nav entry with a `screen`: the screen a native shell opens first

## Source

Feature entry point: `src/feature.ts`.

## Tests

```bash
cd samples/recipes/screens-nav
bun test
```
