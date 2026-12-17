---
"@cosmicdrift/kumiko-renderer": patch
---

Native lists draw a row action with `display: "button"` as a button on the row, like the web table does.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A row action can be a button on native list rows
detail: A row action with `display: "button"` was only reachable through the swipe, the menu or the detail page in the native app. The first such action a row offers now stands at the end of the row and runs with one tap; it is blocked while its write runs. The other `display` values change nothing in the native app.
migration: None. An action that should stay in the menu on phones must not set `display: "button"`.
-->
