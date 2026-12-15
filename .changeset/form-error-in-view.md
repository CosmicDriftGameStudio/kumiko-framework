---
"@cosmicdrift/kumiko-renderer": patch
---

A refused submit scrolls to the form's error banner when no field can show the error.

<!-- kumiko-changes
feature: renderer
type: fix
title: A refused save no longer goes unnoticed in a long form
detail: When the server refused a submit with an error that belongs to no field (a lock, a missing contract, a conflict), the message appeared in the banner at the end of the form, below the visible part of a long one, so the button seemed to do nothing. The form now scrolls that banner into view, on the web and in native apps. Field errors still focus the first invalid field.
migration: None.
-->
