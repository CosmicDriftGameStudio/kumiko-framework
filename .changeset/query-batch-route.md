---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-testing": patch
---

Many small queries can travel as one request: `POST /api/query-batch` and `useQuery(..., { batch: true })`.

<!-- kumiko-changes
feature: framework
type: improvement
title: Query batch route for menu counters and other small live queries
detail: POST /api/query-batch takes up to 50 queries and answers one slot per query, a slot is the data or, on failure, the error plus the httpStatus /api/query would have answered; every query is authorised on its own and an error stays in its slot. useQuery takes batch true to bundle queries of the same moment into one request. The generated API docs list the route, stack.http.queryBatch is the test helper.
-->
