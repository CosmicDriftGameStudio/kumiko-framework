---
"@cosmicdrift/kumiko-renderer": patch
---

A long form scrolls inside its own surface only: the hidden inputs of switches and radios no longer stretch the document, so bringing an error into view cannot shift the whole page.

<!-- kumiko-changes
feature: renderer
type: fix
title: A long form no longer stretches the page beyond its scroll surface
detail: The hidden inputs of switches and radios are absolutely positioned and had no positioned ancestor inside the form's scroll surface, so they stretched the document and bringing an error into view could shift the whole page. The scroll surfaces of screen, drawer and pinned-footer forms now anchor them.
migration: None.
-->
