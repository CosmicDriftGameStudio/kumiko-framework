---
"@cosmicdrift/kumiko-renderer": patch
---

The info bar of an editor moves its links below the text when the bar is narrow. In the mail editor's "More settings" the text no longer breaks after every word.

<!-- kumiko-changes
feature: renderer
type: fix
title: The info bar of an editor stays readable in a narrow column
detail: The links kept their full width and squeezed the text to one word per line, visible in the mail editor under "More settings" on a template with its own version. The links now wrap below the text.
-->
