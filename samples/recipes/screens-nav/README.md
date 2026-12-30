# App screens and navigation example

Register screens and navigation.

## What it shows

- `r.screen` + `r.nav` with cross-feature parents
- How the admin shell discovers the tree
- A navigate row action with `filter` opens a list already narrowed by one facet (`{ field, value }` or `{ field, valueField }`); a notification target carries the same `filter`
- `home: true` on a nav entry with a `screen`: the screen a native shell opens first
- `slots.beforeForm` on an edit screen: a component rendered full width above the first section (next to `afterForm`)
- Phone "New" button (not data, so not in `src/feature.ts`): render the app's component inside the renderer's `FloatingAction` (`@cosmicdrift/kumiko-renderer/web`); it is fixed bottom right below `md` and keeps room at the end of `<main>`, so the last row stays readable

## Source

Feature entry point: `src/feature.ts`.

## Tests

```bash
cd samples/recipes/screens-nav
bun test
```
