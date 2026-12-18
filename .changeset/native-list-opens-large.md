---
"@cosmicdrift/kumiko-renderer": patch
---

A native list page opens with its large title already on the first opening after a cold start. Its loading, error and "no access" notices start below the translucent navigation bar.

<!-- kumiko-changes
feature: renderer
type: fix
title: List pages open with the large title on the first opening
detail: The route options of entityList and projectionList pages ask for the large title before the list mounts, because iOS ties the title to the scroll view it finds when the page appears. In the brand look a list whose own title differs from its menu label keeps the small bar, and so does a list behind visibleWhen. Loading, missing-entity, bad-shape and access-denied notices of screens stand in ScreenStateFrame; the web is unchanged.
migration: None.
-->
