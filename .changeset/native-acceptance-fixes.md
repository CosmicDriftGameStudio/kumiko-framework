---
"@cosmicdrift/kumiko-renderer": patch
---

The native row page leaves out a structured value it cannot draw, and a long large title shrinks with its length.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native: no [object Object] on the page behind a list row
detail: A column whose value is an object or a list of objects, and which names no text format, is left out of the native row page; its web cell is a component the app cannot draw. Give the column a `native` branch in its renderer to show a text. A large title longer than 20 characters now shrinks with its length instead of being cut off.
-->
