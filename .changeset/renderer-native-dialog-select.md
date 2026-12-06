---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native binding gets its dialog and its select and reference inputs, action forms open as sheets, and a row action carries its values into the form it opens.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native shell (preview): dialog, select, reference picker, action forms as sheets
detail: The Dialog and Modal primitives are bound natively. A Modal is a sheet. A plain confirmation becomes the system alert, a dialog with content or typeToConfirm becomes a sheet that shows a failed confirm inline. Input kind select and combobox open a sheet with the options; the combobox searches locally or through onSearchChange, supports multiple selection. onCreate is offered where the core draws the sheet; under the iPhone system sheet the create row is hidden and reported as a gap, because the system does not raise the create window next to the picker. Screens of type actionForm open as a modal sheet. Navigation fixes on native: values a row action maps into its target (params.map) reach the opened form, and a redirect to a screen that is already in the stack returns to it instead of stacking it again. The row menu of a list names its row and has a cancel entry. An extension section whose component the native app does not register is hidden and reported as a gap in development. localeSeparators no longer needs Intl.NumberFormat.formatToParts, which Hermes on iOS does not ship; the native number input crashed on a device without it. It now reads the separators from a seven-digit sample: locales that group only from five digits on (es, pl, pt-PT) got the same sign for group and decimal, so a number input there could not read a grouped value such as 12.345,5; this also fixes the web. New translation keys kumiko.field.none and kumiko.field.required-placeholder. Apart from the number fix, web apps render as before.
-->
