---
"@cosmicdrift/kumiko-testing": minor
"@cosmicdrift/kumiko-dev-server": patch
---

A cleaned-up test stack releases everything it held, and the e2e template records no Playwright trace in CI.

<!-- kumiko-changes
feature: testing
type: breaking
title: Reading a test stack after cleanup() throws, and CI e2e runs record no trace
detail: After `cleanup()` every field of a `TestStack` throws `TestStack: "<key>" was read after cleanup()`, so test processes free the stack's memory; a second `cleanup()` does nothing. Code that needs a value afterwards reads it into a variable first. With `CI` set, `defineAppE2eConfig` records no trace for a local target; failure screenshots stay. The dev server's `stop()` tears down once, later calls return the same promise.
affects: setupTestStack, setupTestStackForSuite
migration: A test that reads a stack field after `cleanup()` reads it into a variable before the cleanup. Nothing else changes for apps.
-->
