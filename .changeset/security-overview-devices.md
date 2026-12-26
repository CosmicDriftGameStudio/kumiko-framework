---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Signed-in devices: equal sign-ins (same browser and address) show as one row with a count, "Sign out" ends all of them, and the current device is marked at its name. Account & Security lists the devices first, names the two-factor state "Off", and updates after the e-mail code is switched on or off.

Device rows no longer show a loopback address, and "deactivate account" is a normal button; only deleting stays red.

<!-- kumiko-changes
feature: sessions
type: improvement
title: Signed-in devices show equal sign-ins as one row and mark the current one
detail: Signing out a grouped row ends all of its sessions. `user-session:revoke` takes onlyThisSession for callers that name every session themselves.
-->
