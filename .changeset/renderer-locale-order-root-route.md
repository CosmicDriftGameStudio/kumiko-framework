---
"@cosmicdrift/kumiko-renderer": patch
---

Translations resolve the preferred locale across all bundles before falling back to the next locale, so an English-only feature bundle no longer beats a later German bundle. At the root URL the shell header and nav tree now see the rendered fallback screen as the active route.

<!-- kumiko-changes
feature: renderer
type: fix
title: German apps no longer show English feature texts; root URL shows header and active menu entry
detail: The translation lookup now asks every bundle for the current locale before trying the next locale stage, keeping bundle order (app overrides first) within a stage. Opening the app on `/` exposes the screen it renders there as `nav.route` for the shell header and nav tree (non-workspace apps).
-->
