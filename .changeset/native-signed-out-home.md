---
"@cosmicdrift/kumiko-renderer": patch
---

A native app can show a page of its own without a session, and a native record page reloads when the form sheet above it closes.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: a page of the app's own without a session
detail: `KumikoNativeRoot` takes `signedOutHome`, a component shown instead of the sign-in while nobody is signed in. Its `openSignIn` prop leads to the sign-in, which then has a link back (and the back key on Android). A session the server ended still goes straight to the sign-in. Without the prop nothing changes there. On Android the back key now also closes the second-factor and email pages of the sign-in; before, it left the app.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Native: a record page reloads when its form sheet closes
detail: A native projectionDetail page, and the page of one of its related lists, reloads when it is on top again after another page or a sheet covered it. Before, it kept showing the state from before the form was sent unless the screen declared `live`.
-->
