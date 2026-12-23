---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New hook `useSubmit` for hand-written screens: it keeps the busy flag and the error of one submit, releases the button when the work ends, and shows a fallback message (and logs the cause) when the work throws.

Fixed: accepting an invitation and verifying or re-sending a two-factor code no longer leave the button locked without a message when the request never reaches the server, and a failed resend of the signup email shows its error.

<!-- kumiko-changes
feature: auth
type: fix
title: Invite acceptance and two-factor verification no longer hang when the network drops
-->
