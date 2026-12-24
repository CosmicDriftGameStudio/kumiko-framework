---
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

The unit and DOM tests of five folders share one stage per folder. The packages themselves are unchanged.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Unit tests of five framework folders share one stage each
detail: Only the framework's own tests in the database layer, server runtime, dev server, web primitives and web widgets are shorter and sorted by topic. Published code and types are unchanged.
migration: None.
-->
