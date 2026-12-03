---
"@cosmicdrift/kumiko-bundled-features": patch
---

The mail supervisor no longer fetches personal mailboxes whose owner left the tenant.

<!-- kumiko-changes
feature: inbound-mail-foundation
type: fix
title: Personal mailboxes of former tenant members are no longer fetched
detail: The sync supervisor skips accounts with an owner who holds no membership in the account's tenant. Shared mailboxes are unaffected. Stored credentials of such a mailbox are not deleted; disconnect the account to remove them.
-->
