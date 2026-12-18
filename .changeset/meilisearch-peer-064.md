---
"@cosmicdrift/kumiko-framework": minor
---

The optional peer `meilisearch` of the framework is now `^0.64.0`.

<!-- kumiko-changes
feature: framework
type: breaking
title: meilisearch peer raised to ^0.64.0
detail: The Meilisearch search adapter (`@cosmicdrift/kumiko-framework/search/meilisearch`) is built and tested against meilisearch 0.64; the optional peer range moved from `^0.63.0` to ^0.64.0.
affects: createMeilisearchAdapter
migration: Apps with Meilisearch search raise `meilisearch` to `^0.64.0` in their package.json and run `bun install`. Apps without Meilisearch search change nothing.
-->
