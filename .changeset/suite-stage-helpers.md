---
"@cosmicdrift/kumiko-testing": patch
---

Integration tests of one folder can share one stage: a new tenant per call, probe handlers, stored events and subject keys come from `@cosmicdrift/kumiko-testing/helpers`.

<!-- kumiko-changes
feature: testing
type: improvement
title: Shared stage helpers for integration suites
detail: `userOfNewTenant(roles)` gives a user in a tenant of its own, so tests share one stack without seeing each other's rows; `colleagueOf(user)` is another user of that tenant. `probeWriteHandler` builds a handler that only runs a probe, `outcomeOf(response)` reads "200" or "429 cap_exceeded", `storedEvents(db, where)` lists events oldest first. `emptyStackBeforeEachTest(stack)` empties the event store, projections and store tables, `subjectKeysForEachTest()` gives every test new subject keys in memory. `runJob(stack, name, payload?, meta?)` starts a job and waits until it and everything it triggered is done, `writtenAt(instant, write)` stores the events of a write with an earlier date.
migration: None, additive.
-->
