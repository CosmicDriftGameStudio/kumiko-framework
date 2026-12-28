---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-feature-ast": minor
---

`BrandingLogoTile` no longer accepts the unused `letter` prop.

<!-- kumiko-changes
feature: branding
type: breaking
title: BrandingLogoTile has no letter prop any more
detail: The prop had no effect since the tile draws nothing without an own logo.
migration: Run kumiko-upgrade --apply; it removes the letter attribute wherever you render BrandingLogoTile. Props spread into it are only reported.
codemod: scripts/codemod/branding-logo-tile-letter.ts
affects: BrandingLogoTile
-->
