---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A projectionDetail layout takes `sectionStyle: "cards"` and its sections take `width: "half"`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: projectionDetail sections as cards, two side by side
detail: `layout.sectionStyle: "cards"` draws every section as a framed card with its title in the card header instead of an unframed block with an uppercase label, also in tabs mode and for a section alone in its tab. `width: "half"` on a section puts two consecutive visible half sections in one row from `lg` up; a lone half section stays half width on the left. Boot rejects `width` without `sectionStyle: "cards"`, `width: "half"` together with `showOnNarrowOnly`, `sectionStyle: "cards"` together with `photosBeside`, and `sectionStyle` or `width` on an entityEdit screen, where they have no effect. The "on this page" navigation is not shown in cards mode.
-->
