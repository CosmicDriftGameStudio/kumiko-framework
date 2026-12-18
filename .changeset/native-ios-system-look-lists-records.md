---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

On the iPhone system look, lists and records follow the system: list rows are white cells whose separator runs under the chevron, a status dot appears only for a state that needs attention, and a settled status is not repeated. A record shows no empty fields and no field the header already says, titled blocks become their own groups, the status is a grey line, and a linked value is grey with a chevron. New blocks for custom screens: `NativeSwitchCell`, `NativeParagraphCell`, `NativeSectionHeader`, `maxLength`, `onFocus` and `ref` on `NativeTextCell`, `numberOfLines` on value and status cells, and the symbols `compose`, `photo-stack`, `pause`, `alert-triangle-fill`, `alert-circle-fill`. The IP column of the own-sessions list is hidden on the phone.

<!-- kumiko-changes
feature: renderer
type: improvement
title: iPhone lists and records follow the system look, new blocks for custom screens
detail: In the iPhone system look (not the brand look, not Android) list rows are white cells with the separator running to the right edge, a status dot only marks a warning or error state and a settled status text is dropped, a status line repeating the title is grey. Records hide empty fields and fields already in the header, titled blocks are their own groups with the title outside, the status is a grey line with a dot only for an exception, and a linked value is grey with a chevron. The sign-in "forgot password" action is a plain button. `NativeSwitchCell`, `NativeParagraphCell` and `NativeSectionHeader` are new, `NativeTextCell` takes `maxLength`, `onFocus` and `ref`, value and status cells take `numberOfLines`, and five symbol keys have an iOS and an Android counterpart. The `ip` column of the sessions "mine" screen is hidden on narrow screens.
migration: None.
-->
