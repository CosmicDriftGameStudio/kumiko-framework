---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

A select facet takes `allLabel: false` (no "All" chip), image-only columns keep a screen-reader header, a projectionDetail header action can be `kind: "download"`, `namedFilterFacet.placement: "first"` draws named filters before the facets, a dashboard list panel takes `footnote`, and a projectionList takes `defaultFilters` like an entityList.

<!-- kumiko-changes
feature: renderer
type: improvement
title: download header action, namedFilterFacet.placement, dashboard list footnote, facet allLabel false
detail: A select facet's allLabel may be false and then draws no "All" chip. A column with renderer format image gets its header text for screen readers only. A projectionDetail action with kind "download" (query returning { fileName, url }, payload via map/pick, showOnTabs, visible, icon) downloads like a toolbar download action; it is its own type (ProjectionDetailAction), so lists, dashboards and sections cannot declare it, and its query ref is checked at boot. namedFilterFacet.placement "first" draws the named filters before the screen facets. A dashboard list panel takes footnote (i18n key), drawn below the table. A projectionList takes defaultFilters (same semantics as entityList: applies while the URL has no value, reset returns to it).
-->
