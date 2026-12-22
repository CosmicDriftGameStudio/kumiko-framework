---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-testing": patch
---

Integration test setup builds a fresh test database in one round trip.

<!-- kumiko-changes
feature: testing
type: improvement
title: Integration test setup builds a fresh test database in one round trip
detail: `setupTestStack` creates the entity tables of a throwaway database in a single statement batch. Persistent and named test databases keep the per-table push.
migration: None.
-->
