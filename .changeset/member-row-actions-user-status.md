---
"@cosmicdrift/kumiko-bundled-features": patch
---

The data-rights actions in the /members row menu follow the member's account status: "Restrict account" and "Delete account" show only for an active account, "Lift restriction" only for a restricted one. The team list rows carry the account status as `userStatus` (null for pending invitations).

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: Members row menu shows restrict, lift and delete by account status
detail: `DATA_RIGHTS_MEMBER_ROW_ACTIONS` used the membership status for all actions, so "Restrict account" and "Lift restriction" appeared together and "Delete account" also on accounts already in deletion. The `tenant:query:team:list` rows now carry `userStatus`; restrict and delete require `userStatus` active, lift requires restricted, next to the active membership.
-->
