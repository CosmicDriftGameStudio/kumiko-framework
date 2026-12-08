---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
---

Native session storage, audio recording and push registration; push devices per session in `channel-push`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native session storage, audio recording and push
detail: `NativeSystemControls` gains the optional entries `secureStorage`, `startAudioRecording` and `push`. With `secureStorage` the native root keeps the session token on the device, checks it against the new `GET /api/auth/session` on start and deletes it on sign-out or a 401. A file field that accepts audio offers "Record" next to "Choose file" and records in a sheet. With `push` the app asks for permission after sign-in, registers the device token through `channel-push:write:register-device` and opens the screen named in a tapped notification.
-->

<!-- kumiko-changes
feature: files
type: fix
title: Upload file name from a plain form field
detail: `POST /api/files` reads an optional text field `fileName` and stores it instead of the multipart filename, which React Native percent-encodes ("Sprachnotiz%2007.12.m4a"). The native file server sends it with every upload; without the field the multipart name is used as before.
-->

<!-- kumiko-changes
feature: channel-push
type: improvement
title: Push devices per session
detail: `channel-push` stores one push device per session (`register-device`) and removes it when the session is revoked. Without `resolveToken` the push channel sends to every device of the user; with `resolveToken` it behaves as before.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native forms follow the iOS system apps
detail: On a pushed iOS form page the submit action moves into the navigation bar as a check mark, delete and other side actions become rows at the end of the form, and the footer with cancel disappears. Back or a swipe with unsaved changes asks through the system action sheet before discarding. A changed text field keeps its row shape, the bar shows the record's title instead of the "New …" menu label when an id is present, the bar has no hairline, and the sign-in page groups e-mail and password in one card.
-->
