---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-dev-server": patch
"create-kumiko-app": patch
---

Fixes found while following the guides in fresh apps.

<!-- kumiko-changes
feature: renderer
type: fix
title: An empty row at the end of a list no longer blocks saving
detail: Tab in the last cell adds a row. Rows at the end with nothing typed in them are now dropped on save.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Invoice-like lists fit into the form without sideways scrolling
detail: A screen form with a list wider than the default column widens to 896px, unless the screen sets layout.width or has a sidebar.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: A custom screen without a component says which file and key to add
detail: The message names clientFeatures in src/client.tsx and, for a feature of your own, components in src/features/<name>/web/index.ts, keyed by the screen id.
-->

<!-- kumiko-changes
feature: guards
type: fix
title: Reading a table built inside a query factory no longer fails the check
detail: A table built from a factory parameter in an app with r.crud or r.entity counts as an entity table. Reads pass, direct writes are findings.
-->

<!-- kumiko-changes
feature: managed-pages
type: fix
title: A new page can be saved without a description or preview image
detail: The form sent null for empty fields, which the create handler rejects. managedPagesClient now also brings the labels of the document editor.
-->

<!-- kumiko-changes
feature: dev-server
type: improvement
title: A new app has a user menu with sign-out in the header
detail: The generated src/client.tsx renders UserMenu next to the assistant button.
-->

<!-- kumiko-changes
feature: dev-server
type: fix
title: Style changes are picked up when the dev server runs without a terminal
detail: The Tailwind watcher ended at once when stdin was closed, for example under a process manager or in CI, so changes to styles.css showed up only after a restart.
-->
