---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Select fields take `radioVariant: "card"` for radio cards.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Explicit radio cards for select fields
detail: A select with `display: "radio"` takes `radioVariant: "card"` for card choices with static or query options; an `aside` on optionsQuery rows no longer switches to cards by itself. Boot validation rejects `radioVariant` without `display: "radio"`. On multiSelect, optionsQuery rows take `disabled` and `hint`; `aside` is select only.
-->
