---
"@cosmicdrift/kumiko-renderer": patch
---

A select field with a single option shows its whole label instead of cutting it off with "…".

<!-- kumiko-changes
feature: renderer
type: fix
title: A select with one option shows its whole label
detail: The segmented control capped each segment at the group width, which is 1px narrower than a lone segment, so its label was truncated. Controls with more options look as before, and labels wider than the column still end in "…".
-->
