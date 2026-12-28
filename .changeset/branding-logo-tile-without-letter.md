---
"@cosmicdrift/kumiko-bundled-features": minor
---

`BrandingLogoTile` no longer accepts the unused `letter` prop.

<!-- kumiko-changes
feature: branding
type: breaking
title: BrandingLogoTile has no letter prop any more
detail: The prop had no effect since the tile draws nothing without an own logo.
migration: Remove the letter attribute wherever you render BrandingLogoTile.
affects: BrandingLogoTile
-->
