---
"@cosmicdrift/kumiko-renderer": patch
---

Hand-built native screens can use the system look: `NativeGroup`, `NativeCell`, `NativeValueCell`, `NativeButtonCell`, `NativeTextCell`, `NativeStatusCell`, `NativeMailRow`, `NativeTitleSubtitle`, `NativeContentUnavailable`, `NativeSwipe` and a `NativeSheet` with cross and check mark are exported from `@cosmicdrift/kumiko-renderer/native`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Hand-built native screens get system building blocks
detail: Apps no longer draw their own cards, colour bars and text links for hand-built native screens. Grouped lists with cells (navigation, value, button, text input, status), a mail-list row with swipe and hold menu, the grey line under a large title, an empty view and a sheet with a cross on the left and a check mark on the right take colours and fonts from the theme and accept no style prop. See docs/guides/mobile-custom-screens.md.
migration: None. The blocks are new exports.
-->
