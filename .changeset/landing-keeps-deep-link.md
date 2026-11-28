---
"@cosmicdrift/kumiko-bundled-features": patch
---

A login opened on a deep link (for example `/members`, or a URL with a valid `returnTo`) keeps the user on that page; the `postAuthLanding` path only applies to a login opened on `/` or the login page.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Login keeps the opened page instead of jumping to the landing page
detail: The `postAuthLanding` path now applies only when the login was opened on `/` or the login page. A login shown on another page, or with a valid `returnTo`, stays there; a valid `next` still wins. Signup and invite acceptance are unchanged.
-->
