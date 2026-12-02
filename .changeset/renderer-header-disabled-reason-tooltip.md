---
"@cosmicdrift/kumiko-renderer": patch
---

A disabled page-header action shows its reason as a tooltip and screen-reader description instead of a text line under the button.

<!-- kumiko-changes
feature: renderer
type: fix
title: A disabled page-header action shows its reason as a tooltip, not as a line under the button
detail: Header actions in the shell header stay in one row again. The disabledReason of a disabled action is the tooltip of its button and is announced to screen readers through aria-describedby; the overflow menu on narrow screens still prints it as text. Step, banner and guidance actions and form menu actions keep the visible reason line.
-->
