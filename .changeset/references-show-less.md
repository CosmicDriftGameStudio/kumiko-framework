---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

A reference gives away no more than the reader may see: no `_refs` for a reference field the role may not read, only id and name for a reference to a user.

<!-- kumiko-changes
feature: user
type: breaking
title: References to a user carry only id and display name
detail: `_refs` for a reference to `user` holds `id` and `displayName`, no longer the whole account (email, status, locale, global roles). A further field comes along only when the reference field names it as `labelField`. Other entities are unchanged; any entity can narrow its references with `fieldsShownInRefs`.
affects: _refs
migration: An app whose own code reads another field of a referenced user from `_refs`, for example `row._refs.assigneeId.email`, names that field as `labelField` on the reference field or loads the user through a query with its own access rule. Generated lists and forms change nothing.
-->

<!-- kumiko-changes
feature: tenant
type: fix
title: A reference field that may not be read leads nowhere
detail: Where `field.access.read` (role or row rule) refuses a reference field, the list and detail answer has no `_refs` entry for it, and list screens drop the column for roles that may read it on no row.
-->
