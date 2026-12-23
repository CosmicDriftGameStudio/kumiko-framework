---
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-renderer": minor
"@cosmicdrift/kumiko-bundled-features": patch
---

Six screen settings and one deprecated flag are gone: where a new design was meant to replace the old one, only the new one is left.

<!-- kumiko-changes
feature: renderer
type: breaking
title: Every list in the web has the reset button for search, sort, page size, facets and date range
detail: The button appears while something differs from the screen defaults, the trash view included. A list whose toolbar has no other content shows no reset button. The facet-only reset button next to the filters is gone. The phone list is unchanged; its reset still resets the filters only.
affects: table.resetAll, listDefaults, DataTable, onFilterReset
migration: `table.resetAll`: remove the option (screens and `listDefaults`). A custom `DataTable` or `RenderList` that passed only `onFilterReset` gets no reset button on the web; pass `resetAll`. Browser tests that click `facet-reset` click `list-reset-all` instead.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Every actionForm in a web drawer has Cancel in its footer
detail: A screen with `cancelTarget: false` has none. Cancel asks before discarding unsaved input, like the close button. The phone drawer has no Cancel; on Android, forms that had opted in lose it there, back and the close button stay.
affects: cancelInDrawer
migration: `cancelInDrawer`: remove the option.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Detail screens always refetch live, lists always have keyboard row navigation
affects: live, table.keyboardNavigation
migration: `live` on a projectionDetail screen: remove the option. `table.keyboardNavigation`: remove the option. Screens that had set either to `false` now behave like all others.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: Record headers always show metrics as tiles
detail: Screens that used the plain band now show KPI tiles. The flat header of a detail opened in a drawer keeps the band, also for screens that used tiles; the value keeps its tone colour, the tile icon is not drawn.
affects: metricsStyle, metric test ids
migration: `metricsStyle`: remove the option. Tests that read `…-metric-<field>-label` or `-value` in a record header read the tile `…-metric-<field>` instead.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: A form-wide error stays right above the buttons on every form
detail: Applies to entityEdit, configEdit and actionForm. Where the action bar is pinned the message sits outside the scrolling part, otherwise directly above the buttons; it is scrolled into view only when it is off screen. Before, it sat below the fields unless an actionForm asked for the top. Errors of the whole form, of extension sections and of screen actions share the place. Own `Form` primitives draw `errorBanner`.
affects: formErrorOnTop, FormProps.topBanner
migration: `formErrorOnTop`: remove the option (also as `RenderEdit` prop). `FormProps.topBanner` is now `errorBanner`; draw it next to your action bar.
-->

<!-- kumiko-changes
feature: renderer
type: breaking
title: The unused disabledReasonVisible flag is removed
affects: disabledReasonVisible
migration: `disabledReasonVisible`: remove the option. Nothing looks different.
-->
