---
"@cosmicdrift/kumiko-renderer": patch
---

A custom screen registered with `lazyScreen` shows the loading banner until its code has arrived.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Custom screens can load their code when they are opened
detail: Register a custom screen as lazyScreen(() => import("./my-screen")) in clientFeatures.components and its code leaves the start bundle. The renderer shows the usual loading banner until the code has arrived; if loading it fails, the reload button of the error card reloads the page. Screens registered as plain components behave as before.
-->
