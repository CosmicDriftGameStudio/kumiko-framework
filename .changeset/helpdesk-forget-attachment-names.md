---
"@cosmicdrift/kumiko-bundled-features": patch
---

Forgetting a user also removes the file entries of helpdesk attachments.

<!-- kumiko-changes
feature: helpdesk
type: fix
title: Forgetting a user removes the file entry of an attachment on a helpdesk reply
detail: The bytes of a file that an operator attached to a reply were erased, but its entry with the file name stayed in the system tenant when the forget ran on the user's own tenant. The entry is now erased together with the bytes.
-->
