---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New hook `useSubmit` for hand-written screens: it keeps the busy flag and the error of one submit, releases the button when the work ends, and shows a fallback message (and logs the cause) when the work throws.

Fixed: accepting an invitation and verifying or re-sending a two-factor code no longer leave the button locked without a message when the request never reaches the server, and a failed resend of the signup email shows its error.

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: Invite acceptance and two-factor verification no longer hang when the network drops
detail: Accepting an invitation, verifying or re-sending a two-factor code and re-sending the signup email now show an error and release the button when the request fails. The screens use the new hook `useSubmit(unexpected)` from `@cosmicdrift/kumiko-renderer`, which returns `submitting`, `error`, `setError` and `submit(work)`.
migration: None.
-->
