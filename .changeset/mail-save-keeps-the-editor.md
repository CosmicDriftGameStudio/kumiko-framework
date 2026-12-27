---
"@cosmicdrift/kumiko-document-designer": patch
---

Saving a mail template keeps the editor on screen, so text typed and buttons pressed right after "Save" are no longer lost.

<!-- kumiko-changes
feature: document-designer
type: fix
title: Saving a mail template no longer loses what you type next
detail: Saving remounted the whole mail editor once the reload had finished. Text typed in between was dropped, the page jumped to the top and a click on "More settings" could get lost; the first save of a template showed a loading screen on top. The editor now stays mounted through a save and a publish and takes over the stored state. Reset, copy and a language switch still load the editor from the stored row.
-->
