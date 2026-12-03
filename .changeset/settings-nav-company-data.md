---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A top-level nav group can opt in to `collapsible: true` and is then drawn as a row with icon and chevron that opens and closes, instead of a static heading. A config key mask takes `multiline: true` (type "text" only) for a multi-line input. A config key and a text field take `format` (`email`, `url`, `website`, `iban`, `bic`, `vatId`; the field formats `website`, `bic` and `vatId` are new): the value is checked on write and, in generated settings forms, while typing, with a message at the field. The company details settings have three sections, multi-line address and management, and checked email, website, VAT ID, IBAN and BIC. The documents feature takes `listToolbarActions` to put header buttons (for example a primary "Upload document") on the document list. Switching workspace now lands on the first screen of the first nav group (children in nav-tree order) instead of skipping groups; `qualifyNavId` leaves an already qualified nav id unchanged and `firstNavScreenId` is exported from the web entry. A workspace with `placement: "sidebar-footer"` (for example settings) leaves the workspace dropdown and shows as an icon entry at the bottom of the sidebar; inside it the sidebar shows its title and a "Back to work" link to the default workspace. A configEdit form keeps Save disabled while a field shows a validation error, confirms a save with a "Saved" notice, and offers "Reset to default" only where the field holds a value of its own. `WorkspaceShell` takes `navIcons="top-level"`: with `navStyle="plain"` the nav icons then show on top-level entries and groups (children stay without). The bank section of the company details is ordered bank name, IBAN, BIC.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Collapsible nav groups, multi-line and checked config keys, document list toolbar actions
detail: NavDefinition accepts collapsible (true) on a top-level group; ConfigMask accepts multiline (true); ConfigKeyDefinition and TextFieldDef accept format (website, bic and vatId are new TextFieldDef formats), validated by set.write and by the generated settings form with a per-format message. Tenant company details gain three sections and format checks. WorkspaceDefinition accepts placement: "sidebar-footer". documents accepts listToolbarActions for the list screen header.
-->
