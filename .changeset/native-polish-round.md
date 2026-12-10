---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-it": patch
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
detail: Android list rows keep end padding and filter chips sit on the page with tonal selection. Audio rows show "–" until the duration is known and drop the chevron; opening a file shows a spinner. Multi-line required fields use the same placeholder as single-line ones. Signing out asks first ("Sign out?" in all bundled languages); Android outlined fields with a leading icon float their label correctly and drawn sheets keep clear of the status bar. Navigating with a qualified screen id opens the screen natively, as on the web.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Native list rows offer their actions on both platforms
detail: iOS lists no longer show a floating create button under the bottom search; New stays in the navigation bar. Android rows with actions get a trailing more-actions button that opens the row menu, while long press keeps starting selection. Chart range buttons apply month windows like the web, and form fields draw no symbols, so their names line up. Android section headings use sentence case in the accent colour, the row menu has a grab bar and action symbols instead of a Cancel entry, the sign-in page uses outlined fields, and a locked choice shows no arrow. Long large titles are set smaller instead of being cut off, and the start page's status card keeps readable text in dark mode. A list inside a native form is drawn as a card of rows with its multi-line columns shown in full, instead of a nested virtualized list.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native accent colour is its own theme role, tint
detail: The theme roles tint and tint-foreground set the colour of native main actions, the Android switch and the navigation tint; the web ignores them. A neutral base colour (black or white style) no longer makes native actions black, native apps now show iOS system blue or Material blue instead. A coloured primary stays the accent.
-->
