---
"@cosmicdrift/kumiko-renderer": patch
---

`KumikoNativeRoot` takes `pushRoles`: only users holding one of these roles are asked for the notification permission at sign-in.

<!-- kumiko-changes
feature: renderer
type: improvement
title: The native app asks only the roles that receive notifications
detail: With systemControls.push set, every signed-in user was asked for the notification permission, also roles the server never notifies. The new pushRoles property of KumikoNativeRoot and KumikoNativeApp names the roles that receive notifications; the others are neither asked nor registered.
migration: None. Without pushRoles everyone is asked as before.
-->
