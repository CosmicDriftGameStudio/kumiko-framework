---
"@cosmicdrift/kumiko-renderer": patch
---

Native record pages open the targets named in the header subtitle, and list rows keep their computed fields while there is no connection.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native header subtitle parts with `navigate` are links; `rowDecoration` fields survive a lost connection
detail: The native `projectionDetail` header showed every subtitle part as plain text, also one that declares `navigate`; such a part now opens its target. `useRowDecoration` dropped the decoration on any error. It now keeps the last answer when the refresh fails with `network_error`, like the rows themselves; a refused query still shows the plain rows.
-->
