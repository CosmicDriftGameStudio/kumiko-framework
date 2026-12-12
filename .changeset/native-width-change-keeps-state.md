---
"@cosmicdrift/kumiko-renderer": patch
---

On a tablet, resizing the window (Split View, Stage Manager, rotating) keeps the page you are on, the way back and what you typed in a form.

<!-- kumiko-changes
feature: renderer
type: fix
title: Resizing the window keeps your page and unsaved input
detail: Switching between the narrow and the wide layout no longer sends you back to the start page. The page on top, the history behind it, unsaved form input, the wizard step, the active tab and the scroll position of form and detail pages carry over, and the leave question for unsaved edits still applies.
-->
