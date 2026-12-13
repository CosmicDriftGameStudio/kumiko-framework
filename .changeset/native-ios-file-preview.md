---
"@cosmicdrift/kumiko-renderer": patch
---

Forms on the iPhone have no frame around their cards, and the page of a web-only screen is centred.

<!-- kumiko-changes
feature: renderer
type: improvement
title: iPhone forms without frames, a centred page for web-only screens, files open in the system preview
detail: On iOS the cards of a form have no hairline unless the app uses the brand look, and their text is 17 points like other rows. A hand-built screen without a native component shows a centred symbol, text and button. The native-shell template opens files and photos with the iOS preview (zoom, share, close) through `@react-native-documents/viewer`; add the package and the new `openFile` from `device-controls.ts` to an existing shell.
-->
