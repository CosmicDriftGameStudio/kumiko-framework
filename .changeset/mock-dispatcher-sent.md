---
"@cosmicdrift/kumiko-renderer": patch
---

`createMockDispatcher` records what a screen sent in `sent`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The mock dispatcher lists the commands a screen sent
detail: `createMockDispatcher(...).sent` holds each write and each command of a batch in order, so a test can assert on it without a spy handler.
migration: None. Code that builds a `MockDispatcher` by hand adds `sent: []`.
-->
