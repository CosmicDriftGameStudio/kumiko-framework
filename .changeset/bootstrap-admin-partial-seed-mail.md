---
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A bootstrap owner row that an interrupted boot left without its membership is now completed as a created account, so the set-password mail still goes out once. When the owner has no password and no mail was sent, the boot logs an error with the way out.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: bootstrap owner of an interrupted boot still gets the set-password mail
detail: `seedBootstrapAdmin` reports `created: true` when it completes its own passwordless account that lacked a tenant membership, so `sendSetPasswordMail` sends the mail. A failed or skipped mail, or a boot that finds the passwordless owner without sending, logs an error that points to Forgot password or a restart instead of a warning.
-->
