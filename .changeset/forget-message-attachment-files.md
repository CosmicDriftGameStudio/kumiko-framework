---
"@cosmicdrift/kumiko-bundled-features": patch
---

Forgetting an imported mail deletes its attachment files at once.

<!-- kumiko-changes
feature: inbound-mail-foundation
type: fix
title: Forgetting a mail deletes its attachment files at once
detail: The handler `forget-message` promised to remove a mail for good, but only marked the attachments as deleted; their files stayed in storage until the soft-delete cleanup, 30 days by default. They are now deleted together with the stored original. If the storage refuses, the mail stays and the call can be repeated.
-->
