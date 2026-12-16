---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native shell stays signed in for the whole server session instead of asking for the password when the eight-hour token runs out. With `secureStorage` it stores a device secret after each sign-in and renews the token with it; a start without network opens the app from the stored user. `appLock: { afterSeconds }` on `KumikoNativeRoot` asks for Face ID, fingerprint or the device passcode at a start with a stored session and after that time in the background, and covers the app whenever it leaves the foreground. Requests, uploads and the live stream refused while the app is open renew once and try again. `appScreens` adds pages only the phone app has, `onSignedOut` lets an app delete its own device data at sign-out.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native apps stay signed in for 30 days and can lock with Face ID
detail: After an interactive sign-in with `secureStorage` the shell calls `POST /api/auth/session/device` and keeps `{ sessionId, deviceSecret, user, expiresAt }` in the secure storage beside the token. An expired or nearly expired token is renewed once through `POST /api/auth/session/renew` (parallel refusals share one renewal); every request, file upload and the live stream refused while the app is open renews and tries once more, the live stream reconnects with the new token. A refusal again right after a renewal ends the session. The new secret is written before the new token. A refused renewal ends the session as "expired", no network or a server error never ends it. Without network at start the app opens from the stored user and refreshes it at the first answer. A server without these routes behaves as before. `appLock: { afterSeconds }` (needs `systemControls.biometrics`) shows a lock page with "Unlock" at a start with a stored session and after `afterSeconds` in the background; the app stays mounted and hidden from screen readers underneath. While the app is not in the foreground an opaque cover hides it. Signing out deletes token and device secret and calls `onSignedOut` (not when the server ended the session). `appScreens` on `KumikoNativeRoot` and `KumikoNativeApp` registers pages only the phone app has by short screen id: reachable through `nav.navigate`, not in menu, search or plus menu, title from `screen:<id>.title`; a server screen with the same id wins. `KumikoNativeApp` takes `renewSession`, `KumikoNativeRoot` passes `outboxSenders` through; `AppLockOption` and `newOutboxId` are exported.
migration: None for the session; the server routes come with the sessions feature. To lock the app, pass `appLock={{ afterSeconds: 60 }}` and a binding with `biometrics`. Apps with own translations add the five `kumiko.native.appLock.*` keys.
-->
