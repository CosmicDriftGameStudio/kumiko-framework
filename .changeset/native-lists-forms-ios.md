---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-document-designer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native lists and forms follow the iOS system apps.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native lists follow the iOS system apps
detail: Lists show their large title again; a header background on a large-title screen hid it on iOS 26. A row shows its title and one subtitle line with localized arrays, enum labels and short timestamps, the time sits in the title line. Context menus put destructive actions last in their own group. An empty list or a search without results shows a centered empty state with a symbol. A primary list action that is not called "create" goes into the bar as plus. The page behind a tapped row shows "Edit" in the navigation bar instead of as a row.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native forms follow the iOS system apps
detail: A sheet with unsaved input asks before it closes and cannot be swiped away; action forms and create pages report unsaved input, so leaving a create page with input asks as well. Config forms group their fields in one card and show an inherited value as the placeholder instead of a note under every field. A multi-select is one group of switch rows. Edit forms whose side actions confirm or carry an icon get rows at the end instead of the footer bar. A field error shows one message without a frame, and the form scrolls to the first error only when it is hidden. Leaving a field runs its blur check, an input icon is drawn in the row, and the web section navigation is left out on purpose.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native text for list columns with a React cell
detail: A column renderer can carry `native` next to `react`: a format spec the native list uses for its text, since React cells do not run there. `i18nText` takes an optional `field`, the row field that holds the key. With `fallbackField` the native list shows that row field when the key has no translation. Members (roles, status) and the template list (title, kind, origin, status) declare it; the template overview returns `titleKey` and `titleFallback`.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Extension sections in native forms
detail: `KumikoNativeRoot` and `KumikoNativeApp` take `extensionSections`, the same name-to-component map the web app gets from its client features, so a framework section such as custom fields runs natively. A section without a native component can declare `component.native: { hint: "<i18n key>" }`; the native form then shows its title with that text as a footnote instead of the "not native yet" gap.
-->

<!-- kumiko-changes
feature: custom-fields
type: improvement
title: No empty custom fields section
detail: The custom fields form section reports itself empty when the entity has no field definitions, so the form leaves out the whole section with its title. Before, it showed "No custom fields defined for <entity>" with the raw entity name; the key `custom-fields.form.empty` is gone.
-->
