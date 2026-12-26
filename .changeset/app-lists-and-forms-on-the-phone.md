---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Lists, forms and headers of the native app changed in ways every app will see.

The app has one main colour, taken from the app theme, also for the floating button. A locked field is plain text without a frame or a required mark. Short lists (up to five rows, nothing filtered, no further page) show no search and no filter. Row titles take up to two lines. A date stands alone at the right edge of a row only when its column sets `cardTime`. A row gets a tile only for a status tone or a person, never for the screen symbol alone. Sorting by hand starts with "Sort" in the menu; only then do rows show handles. A primary action or a lone toolbar action stays visible instead of hiding behind the menu. Forms are left by the back arrow; the cross is gone, the discard question stays. A changed field no longer carries a marker on the phone. In a list sorted by hand, a row without sub-rows shows its button, sub-rows start further right and their chevrons line up with the toggles.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Calmer lists and one main colour in the native app
detail: Set cardTime on a column to keep a date at the right edge of its row. Short lists no longer show search and filter, locked fields show as plain text, and forms are left by the back arrow.
-->
