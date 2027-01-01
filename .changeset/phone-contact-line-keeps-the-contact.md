---
"@cosmicdrift/kumiko-renderer": patch
---

Phone dashboard lists keep the contact when the narrow detail field has nothing to add.

<!-- kumiko-changes
feature: renderer
type: fix
title: Dashboard lists keep the contact on phones
detail: The contact line of a phone list row uses `narrowDetailField` only when no column shows that field and the row has a value; otherwise it shows `detailField`.
-->
