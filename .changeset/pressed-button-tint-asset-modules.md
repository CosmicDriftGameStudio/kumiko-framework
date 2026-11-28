---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

A pressed button gets the primary tint everywhere; the app tsconfig preset declares asset modules.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Readable pressed state on every button
detail: A pressed button (chips, toolbars, facet chips) gets the primary tint (`border-primary bg-primary/10 text-primary`) from `DefaultButton` itself. On the default theme the former `bg-accent` looked like the idle secondary fill.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Asset module types in the tsconfig preset
detail: `presets/tsconfig.app.json` now ships declarations for `*.md`, `*.txt`, `*.woff`, `*.woff2`, `*.ttf`, `*.otf` and `*.png` imports through the Bun loader, so an app that extends the preset typechecks them without its own `.d.ts`. App-owned declarations of the same modules keep working.
-->
