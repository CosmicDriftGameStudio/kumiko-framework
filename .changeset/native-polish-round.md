---
"@cosmicdrift/kumiko-renderer": patch
---

Native screens follow the platform more closely: steadier charts, aligned stat tiles, platform range selector, Android list spacing and chips, audio rows, required-field hints, sign-out confirmation and qualified screen ids.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native charts, tiles and swipe rows behave like the platform
detail: Time axes under two days show clock times, missing values leave a gap, dense column charts keep their bars, long lines drop their dots, range buttons use the system segmented control. Stat tiles align left and a lone tile spans the row. A swipe row only arms the full-swipe action past its open width.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Native lists, files, forms and account polish
detail: Android list rows keep end padding and filter chips sit on the page with tonal selection. Audio rows show "–" until the duration is known and drop the chevron; opening a file shows a spinner. Multi-line required fields use the same placeholder as single-line ones. Signing out asks first. Navigating with a qualified screen id opens the screen natively, as on the web.
-->
