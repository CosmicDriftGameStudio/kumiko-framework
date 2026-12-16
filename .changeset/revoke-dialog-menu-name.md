---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The dialog that revokes someone else's token points to "My tokens", the name the menu entry has now.

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: Revoke dialog names the current menu entry
detail: The confirmation for revoking a member's token told the owner to create a new one under "API-Tokens". The entry is called "My tokens" since the new token form, so `pat.admin.revoke.confirm` now uses that name in all languages.
-->
