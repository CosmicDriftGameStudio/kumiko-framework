---
"@cosmicdrift/kumiko-bundled-features": patch
---

`@cosmicdrift/kumiko-bundled-features/shared/fresh-sign-in` and `/shared/refuse-token-session` are public, so a package that mints credentials in its own handler (an OAuth consent, for example) applies the same fresh-sign-in and token-session checks as the bundled features instead of copying them.

<!-- kumiko-changes
feature: shared
type: improvement
title: Fresh-sign-in and token-session checks are public exports
detail: `freshSignInFailure` (`/shared/fresh-sign-in`) and `refuseTokenSession` (`/shared/refuse-token-session`) were internal. A package that issues credentials in its own handler now imports them instead of keeping a copy.
-->
