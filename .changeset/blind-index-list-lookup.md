---
"@cosmicdrift/kumiko-framework": patch
---

Where conditions with `in`, array values, `ne` and `notIn` now use the blind index of an encrypted column. This applies to every helper that takes `where` (`selectMany`, `updateMany`, `deleteMany`, `countWhere`, joins).

<!-- kumiko-changes
feature: framework
type: fix
title: in, array values, ne and notIn see encrypted rows
detail: On an encrypted lookupable column, in and array values silently missed encrypted rows, and ne and notIn did not exclude them. All four now use the blind index in every helper that takes where (selectMany, updateMany, deleteMany, countWhere, joins).
migration: Updates and deletes with a value list on a field with find "exact" or "fuzzy" now also hit encrypted rows, and ne/notIn now exclude them. Review such calls before upgrading.
-->
