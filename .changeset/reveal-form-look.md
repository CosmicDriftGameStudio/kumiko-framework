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

The page shown after creating a token (and every other `secretMint` reveal) is laid out like a form: title in the page header, values as read-only fields of one width, the closing button in the footer bar.

<!-- kumiko-changes
feature: renderer
type: improvement
title: secretMint reveal looks like the form before it
detail: The reveal uses the form screen layout instead of a bare card. Its title sits in the page header, each value looks like a read-only field with an equally wide copy button, and the closing button stands in the footer bar. `reveal.fields[]` takes an optional `description`, shown as help text below the value. A reveal `hint` renders as a `primary` banner with an info icon. The closing button unlocks after 600 ms, so a double-click on the submit button cannot close the only view of the secret; a test that clicks it right away has to wait until it is enabled. In a dashboard panel the reveal title is left out, the panel already has one.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Shorter warning after creating a token
detail: The warning only says to copy the token now. How to handle the token and where to enter the address stand below the matching value as `pat.created.help.token` and `pat.created.help.address`. The key `pat.created.hint.mcp` is gone; an app that overrides it can delete the override.
-->
