# Handbook knowledge

<!-- show: src/feature.ts#mount -->

Serves the app's handbook to the AI assistant. `kumiko handbuch knowledge` exports
the pages per locale as JSON; the `handbook-knowledge` bundled feature mounts them
as two query tools, so the assistant can answer how-do-I questions from the real
handbook text.

## What it shows

- **Feature** — `createHandbookKnowledgeFeature({ pages, access, publicPath })`.
  No entity, no migration; `access` decides which roles see the tools.
- **readerAccess** — roles for the people-facing catalog and page-html; defaults to `access`.
- **list-pages** — catalog of id, kind, title and questions in the caller's language.
- **read-page** — one page body; the language falls back to the handbook's default
  language, long pages are cut with a visible notice, unknown ids are `not_found`.
- **catalog / page-html** — what the guides screen for people uses (not agent tools): catalog adds
  screens, `exampleSearches` and `reportScreen` (feature options); page-html renders the full
  body as safe HTML, with GFM tables and links to other pages rewritten to `#handbook:<id>`.
- **Test** — `setupTestStack` and HTTP with an `X-Locale` header.

## Files

```
src/feature.ts                              fixed handbook JSON and the feature
src/__tests__/feature.integration.test.ts   list-pages, read-page, fallback, not found, catalog, page-html
```
