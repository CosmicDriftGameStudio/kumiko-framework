---
"@cosmicdrift/kumiko-bundled-features": patch
---

When an admin requests the deletion of a member (`request-deletion-for-user`), all sessions and access tokens of that person end at once, in the same transaction. The mailed cancel link keeps working. A self request leaves the sessions alone, so the person can cancel signed in.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: A deletion requested by an admin signs the member out at once
detail: All sessions and access tokens of the person end with the request; the mailed cancel link still works.
-->
