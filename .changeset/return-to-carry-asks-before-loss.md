---
"@cosmicdrift/kumiko-renderer": patch
---

Carried host input is protected by the leave question while the target is open; the carry is consumed in an effect instead of during render.

<!-- kumiko-changes
feature: renderer
type: fix
title: Carried form input is no longer lost silently when leaving the target
detail: A form that jumps to another screen with its input carried (navigateWithReturnTo) now makes that target count as unsaved input, so leaving it any way but the jump back asks first. useCarriedReturnInput reads in its initializer and consumes in an effect, so a StrictMode double initializer keeps the carry.
-->
