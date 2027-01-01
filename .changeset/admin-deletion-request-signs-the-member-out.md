---
"@cosmicdrift/kumiko-bundled-features": patch
---

When an admin requests the deletion of a member (`request-deletion-for-user`), all sessions and access tokens of that person end at once, in the same transaction. The mailed cancel link keeps working. Without that mail (no `deletionCancelUrl` and `deletionTokenSecret`, no mail delivery, or a failed send) the sessions stay open, because they are the only way to cancel; remove the person from the team to lock them out. A self request leaves the sessions alone, so the person can cancel signed in.

<!-- kumiko-changes
feature: user-data-rights
type: fix
title: A deletion requested by an admin signs the member out at once
detail: All sessions and access tokens of the person end with the request once the mail with the cancel link went out. Without that mail they stay open.
-->
