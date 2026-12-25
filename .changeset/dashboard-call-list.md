---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Existing options: `rowActions` has the same shape as on every other list and dashboard list panels had no buttons per row; a panel could not start closed, and always closing one would hide figures in existing apps; `emptyStart` replaces the whole page while there is no record, which `visibleWhen` cannot, because it hides single panels only.

<!-- kumiko-changes
feature: framework
type: improvement
title: Dashboards work as a daily to-do page, and the app shell is calmer
detail: List panels take `rowActions` and `collapsedByDefault`, header buttons may open a drawer, and `emptyStart` shows a first-run state. The app shells take `settingsScreenId` for a single settings entry in the sidebar. Visible changes for existing apps: list panels have no card frame; phone columns are tappable; date columns without a `dateStyle` read as weekday or day and month; the menu search appears from nine entries; a brand without a logo shows no letter tile; on desktop the title bar no longer repeats a heading the screen draws itself; the sidebar button shows only on keyboard focus while the sidebar is open. On a phone, lists without a header row draw each row as a block with a call button, a menu of up to five entries with icons stands as a bar at the bottom, and the empty title bar and empty overflow button are gone. Due labels have no dot; a date column at the end is right-aligned; `BrandingLogoTile` draws nothing without an own logo. On a wide screen a dashboard title, its date and its main action stand in the title bar, whose left edge matches the page content. A detail page with its name below the bar shows the parent crumb without a trailing separator. The sidebar app name has the same inset and spacing as the entries. In dashboard date columns the next day reads as "tomorrow". On a phone, a list card with a phone column shows its details as one comma line with a round call button. A list of one page with at most ten rows has no range footer, and on a phone no sort line. On a phone the empty-state buttons stack at full width, a toast stands above the bars at the bottom instead of over the title, a list that reads as a menu shows its chevron, and the only button of a drawer form fills the width. A dialog with its own content takes the initial focus itself instead of its first button, unless it has a text entry.
-->
