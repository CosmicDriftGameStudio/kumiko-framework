---
"@cosmicdrift/kumiko-bundled-features": minor
---

`@cosmicdrift/kumiko-bundled-features/shared/fresh-sign-in` and `/shared/refuse-token-session` are public, so a package that mints credentials in its own handler (an OAuth consent, for example) applies the same fresh-sign-in and token-session checks as the bundled features instead of copying them.
