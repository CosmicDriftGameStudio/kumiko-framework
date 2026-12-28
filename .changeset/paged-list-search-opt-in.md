---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": patch
---

Lists built on `pagedListSchema` show a search box only when the query runs a search.

<!-- kumiko-changes
feature: framework
type: breaking
title: pagedListSchema no longer declares `search` unless you pass `searchable: true`
detail: The list screen derives its search box from the schema, so a handler that ignored `search` showed a box that found nothing. `search` is now opt-in, arrives as a string (default ""), and `pageRows` accepts `searchFields` only together with it. The system check history drops its search box.
affects: pagedListSchema, pageRows
migration: Where the handler searches, change `pagedListSchema(FIELDS)` to `pagedListSchema(FIELDS, { searchable: true })`, for `pageRows(rows, query.payload, { searchFields, defaultSort })` and for handlers that read `query.payload.search` themselves. Where it does not search, keep `pagedListSchema(FIELDS)` and drop `searchFields: []`. The type check names every call that needs a change.
-->
