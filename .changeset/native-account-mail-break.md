---
"@cosmicdrift/kumiko-renderer": patch
---

Native: the mail line under the name in the account row breaks after the "@" instead of in the middle of a word, so a narrow iPad sidebar shows it on two clean lines. On a portrait tablet the branded sign-in shows the form first and the aside card below it. The change-password page keeps its "back to account" link when the account page sits at the bottom of the stack (opened from the sidebar's account row), where the header has no arrow.

<!-- kumiko-changes
feature: renderer
type: fix
title: Account row breaks a long mail after the @; portrait sign-in puts the form first; change password keeps a way back
detail: The native account row inserts a break point after the "@" of the mail line under the name (a user without a display name keeps the one-line mail title), so a narrow tablet sidebar wraps the address between name and domain instead of mid-word. A portrait tablet draws the branded sign-in with the form on top and the aside card below (a reversed column, so rotation keeps a focused input; screen readers still read the aside first). The change-password subpage hid its own back link whenever a screen header existed; it now hides it only when the header shows a back arrow, so the account page opened from the sidebar no longer leads into a dead end.
-->
