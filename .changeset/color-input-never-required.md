---
"@cosmicdrift/kumiko-renderer": minor
---

The props of a color input no longer accept `required`.

<!-- kumiko-changes
feature: renderer
type: breaking
title: A color input cannot be marked required
detail: A color swatch always holds a value, so the flag had no effect.
affects: custom screens that pass required to an Input of kind color
migration: The type check fails on `required`. Delete the `required` prop from every `Input` with `kind="color"`; nothing else changes, the field always sends a value.
-->
