---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-document-designer": patch
---

Native lists and forms follow the iOS system apps.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native lists follow the iOS system apps
detail: Lists show their large title again; a header background on a large-title screen hid it on iOS 26. A row shows its title and one subtitle line with localized arrays, enum labels and short timestamps, the time sits in the title line. Context menus put destructive actions last in their own group. An empty list or a search without results shows a centered empty state with a symbol. A primary list action that is not called "create" goes into the bar as plus.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native forms follow the iOS system apps
detail: A sheet with unsaved input asks before it closes and cannot be swiped away; action forms and create pages report unsaved input, so leaving a create page with input asks as well. Config forms group their fields in one card and show an inherited value as the placeholder instead of a note under every field. A multi-select is one group of switch rows. Edit forms whose side actions confirm or carry an icon get rows at the end instead of the footer bar. A field error shows one message without a frame, and the form scrolls to the first error only when it is hidden.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native text for list columns with a React cell
detail: A column renderer can carry `native` next to `react`: a format spec the native list uses for its text, since React cells do not run there. `i18nText` takes an optional `field`, the row field that holds the key. Members (roles, status) and the template list (title, kind, origin, status) declare it; the template overview returns `titleKey`.
-->
