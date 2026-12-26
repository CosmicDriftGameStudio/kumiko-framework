---
"@cosmicdrift/kumiko-bundled-features": patch
---

The invitation page names the person who invited, as the mail does.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Invitation page names the inviter
detail: The lookup behind the invitation page compared the encrypted id of the inviter with the user table, so with subject keys the name was always missing. The id is decrypted first. An inviter who was anonymized or erased is still left out.
-->
