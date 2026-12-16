---
"@cosmicdrift/kumiko-renderer": patch
---

Custom `DataTable` primitives must render the `headerSlot` prop: the list header slot no longer arrives in `toolbarEnd`, and a primitive that ignores `headerSlot` drops the header without an error. Related lists of a native record page that share a query are told apart by their title when they have no `id`. A page that was covered and re-rendered before returning still reloads on return. A second click on "show new data" while all loaded pages of an infinite list reload sends no extra request. A view whose cap usage answers 403 stops watching live events for it. `CAPS_USAGE_QUERY` is exported so the cap-overview feature can pin the name.

<!-- kumiko-changes
feature: renderer
type: fix
title: Several list and native page edge cases
detail: Custom DataTable primitives must render the headerSlot prop, otherwise the list header is dropped silently. Native related lists with the same query but no id no longer collide. The native detail page reloads on return even after a re-render while covered. A second "show new data" click during a full page reload sends no extra request. A cap usage answered with 403 no longer reloads on live events.
migration: Custom DataTable primitives render headerSlot.
-->
