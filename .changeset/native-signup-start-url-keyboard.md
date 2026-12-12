---
"@cosmicdrift/kumiko-renderer": patch
---

The native signed-out start page can open the sign-up directly (`openSignUp` next to `openSignIn`), and text fields with `format: "url"` get the address keyboard without auto-capitalisation or auto-correction, on native and web.

<!-- kumiko-changes
feature: renderer
type: fix
title: start page opens the sign-up directly, url fields get the address keyboard
detail: SignedOutHomeProps gains `openSignUp`, which shows the sign-up page (the sign-in when the app has no sign-up). Input kind "text" takes `format: "url"`, set by the form renderer for url fields; native uses keyboardType url with autoCapitalize none and autoCorrect off, web sets inputMode url, autocapitalize none and autocorrect off. Before, Android turned "https://" into "Https://".
-->
