---
"@cosmicdrift/kumiko-framework": patch
---

A `writeForm` section whose select field names an unregistered `optionsQuery` or `optionsAvailabilityQuery` now fails at boot. Before, the app started and the field stayed empty when a user opened the form.

<!-- kumiko-changes
feature: framework
type: fix
title: Boot checks the option queries of writeForm sections
detail: The check that select and multiSelect fields name registered query handlers ran for actionForm, configEdit and secretMint screens, but not for writeForm sections on a projectionDetail. A misspelled query surfaced only as an empty select. Boot now names the section, the field and the query.
migration: None. If boot now reports a query, correct its name or register the handler.
-->
