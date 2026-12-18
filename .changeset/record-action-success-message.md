---
"@cosmicdrift/kumiko-renderer": patch
---

`successMessage` of a `writeHandler` action now shows its toast on detail and edit screens too. Until now only list rows showed it; a detail screen accepted the option and stayed silent.

<!-- kumiko-changes
feature: renderer
type: fix
title: Detail and edit screens show the successMessage of an action
detail: A `writeHandler` action in `actions` of a projectionDetail, an entityEdit, a section, an expanded row or an empty state shows the toast declared in `successMessage` after the write succeeded.
-->
