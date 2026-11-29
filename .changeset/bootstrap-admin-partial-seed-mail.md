---
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A bootstrap owner row that an interrupted boot left without its membership is now completed as a created account, so the set-password mail still goes out once. A failed set-password mail logs an error; a later boot that finds the owner still without a password logs a warning that points to Forgot password.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: bootstrap owner of an interrupted boot still gets the set-password mail
detail: `seedBootstrapAdmin` reports `created: true` when it completes its own passwordless account that lacked a tenant membership, so `sendSetPasswordMail` sends the mail. A failed or skipped mail logs an error that points to Forgot password; a boot that finds the passwordless owner without sending logs a warning with the same pointer.
-->
