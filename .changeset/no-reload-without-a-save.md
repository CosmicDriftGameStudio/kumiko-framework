---
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-framework": patch
---

The dev server reloads the page only after a file was saved. On Linux it also reacted to changed file permissions, so a page in a fresh codespace kept reloading.

<!-- kumiko-changes
feature: framework
type: fix
title: The dev page reloads only after a save
detail: On Linux the file watcher also reports a changed owner or mode. For server code the dev server already ignored that; for client code every such file cost a rebuild and a page reload, in a fresh codespace for minutes. Now both need a save that was not seen before.
-->
