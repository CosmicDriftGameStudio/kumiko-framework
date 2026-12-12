---
"@cosmicdrift/kumiko-renderer": patch
---

The two-column native sign-in (card beside `signInAside`) no longer collapses to thin strips when the page first opens on a wide window; the panes get pixel widths from the window instead of flex.

<!-- kumiko-changes
feature: renderer
type: fix
title: Two-column native sign-in keeps its width on first open
detail: Opening sign-in or sign-up directly in tablet landscape rendered the aside and the card as narrow empty strips until the device was rotated. The content, aside and card widths are now computed from the window width.
-->
