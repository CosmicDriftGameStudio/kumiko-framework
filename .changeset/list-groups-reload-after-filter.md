---
"@cosmicdrift/kumiko-renderer": patch
---

Grouped lists load their rows again after a filter, search or sort change.

<!-- kumiko-changes
feature: renderer
type: fix
title: Grouped lists show their rows after a filter or sort change
detail: After a filter, search or sort change the groups of a list kept their headings and counts but stayed empty until a heading left the screen and came back, or until "Load more" was pressed. The headings on screen now reload their rows. Affects web and native lists with table.grouping.
-->
