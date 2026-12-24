---
"@cosmicdrift/kumiko-framework": patch
---

Names of referenced rows also appear for camelCase entities with their own backing table.

<!-- kumiko-changes
feature: framework
type: fix
title: Metrics and lists over a camelCase entity with a backingTable show names instead of ids
detail: The framework looked up the table of an entity with a backingTable by comparing the raw entity name with a kebab-case projection name. An entity such as `backedTicket` never matched, so metric groups showed the id of the referenced row and searches over the reference read the entity's default table. The lookup now compares the entity itself.
-->
