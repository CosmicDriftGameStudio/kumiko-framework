---
"@cosmicdrift/kumiko-testing": minor
"@cosmicdrift/kumiko-dev-server": patch
---

A test stack opens 4 + 2 database connections instead of 10 + 3. Tests that fire more than 4 requests at once set `dbPoolMax`.

<!-- kumiko-changes
feature: testing
type: breaking
title: A test stack opens 6 database connections instead of 13
detail: Bun.SQL dials every connection of a pool on the first query, and each one costs Postgres start-up and catalog loading. In an app with 416 integration test files that was a fifth of the CPU time of Postgres. `setupTestStack` and `createTestDb` now default to 4 connections plus 2 for work outside the transaction. Dev and e2e servers keep 10 plus 3.
affects: setupTestStack, setupTestStackForSuite, setupAppTestStack, createTestDb, burst, dbPoolMax
migration: An integration test that calls `burst` with more than 4 requests fails with "exceeds dbPoolMax 4"; pass `dbPoolMax` with the number of parallel requests to `setupTestStack` or `setupAppTestStack`. A race built with a bare `Promise.all` over more than 4 writes needs the same line to keep its full overlap. The same goes for parallel runs that each hold a lock connection while they use another one; on a pool of 4 they wait for each other until the test times out.
-->
