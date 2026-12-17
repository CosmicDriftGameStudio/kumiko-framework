---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native detail pages show a reference field's record name instead of its id, and leave out empty metrics and preview lines.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native detail pages show names, not ids, and no empty lines
detail: A reference field on a native detail page shows the referenced record's label and opens that record when its detail screen is reachable; until the label loads it shows the empty placeholder, and a record the lookup cannot find (deleted, no access, failed query) shows "Not available" (`kumiko.reference.unknown`), never the id. Metrics without a value and without a sub line are left out, and the long-press preview of a list row skips values that are only a dash. An extension section whose react and native names differ mounts the one the app registered.
migration: None.
-->
