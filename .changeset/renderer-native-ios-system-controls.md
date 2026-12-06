---
"@cosmicdrift/kumiko-renderer": patch
---

The native binding looks and behaves like an iPhone app: system menu, swipe on rows, symbols, haptics, sheets with a header bar, grouped form rows and a detail page per row.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native shell (preview): iPhone system controls, sheets with header bar, row detail page
detail: New subpath @cosmicdrift/kumiko-renderer/native-ios (workspace-only like ./native) exports iosSystemControls, which fills the NativeSystemControls contract with the system menu (@react-native-menu/menu), a swipe row (react-native-gesture-handler), haptics and the gesture root; the app adds its Symbol component (expo-symbols) and passes the controls to KumikoNativeRoot. Without controls the core draws sheets and text glyphs. Lists show rows with a colored tile, title, meta line and time; a tap opens a detail page with the row's values and actions, holding a row opens the system menu, swiping shows up to two actions as capsules. Action forms open as sheets with Cancel on the left and the submit action on the right of the header; a picker opened from a sheet slides in as a page of the same sheet. Form fields are rows with the name on the left and the value on the right, neighbouring rows without a hint share one card, a layout placeholder also applies to multi-line text. A select with few options opens the system menu. The toast is a dark capsule with a symbol above the bottom bar. After a form opened from a row's detail page returns to its list, the detail page is closed too. optionTones color the list tile and the status dots on the detail page. Web apps render as before.
-->
