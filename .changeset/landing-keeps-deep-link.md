---
"@cosmicdrift/kumiko-bundled-features": patch
---

A login the auth gate shows over a page other than the app root (for example `/members`) keeps that page; the `postAuthLanding` path only applies to a login on the app root, on the built-in login route, or on your own login page (`loginUrl`).

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Login keeps the opened page instead of jumping to the landing page
detail: The `postAuthLanding` path no longer overrides the page when the auth gate shows the login over a deep link. Own login pages (`loginUrl`), the login route and the app root still get the landing page; a valid `next` still wins. Signup and invite acceptance are unchanged.
-->
