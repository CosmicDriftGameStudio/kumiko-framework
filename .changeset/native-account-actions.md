---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native sign-in can offer sign-up, password reset and account unlock, and the app can show legal links and its version.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native sign-in: sign-up, password reset and unlock
detail: `KumikoNativeRoot` takes `accountActions` ({ signUp, resetPassword, unlockAccount }, all off by default); each turns on a link on the sign-in that opens one page asking for the email and calling the matching `/api/auth` route. The server answers alike for known and unknown addresses, and the mailed link opens the website, where the password is set.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native legal links and app version
detail: `KumikoNativeRoot` and `KumikoNativeApp` take `links` ({ label, url }, label a translation key) and `appVersion`. Links show small under the sign-in and as a group on the account page; only https addresses show and open. The version is a quiet line at the bottom of the account page.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: hide screens from the menu, letter headings from ten rows
detail: `KumikoNativeRoot` and `KumikoNativeApp` take `hiddenScreens` (qualified screen names): those entries and groups left empty vanish from the start page menu, the search and the plus menu; display only, no access rule. Native lists show letter headings only from ten rows.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: field section actions and change password on the account page
detail: The `actions` of a projectionDetail field section are drawn natively under its fields, like the screen actions (danger in red, confirmation dialog, `visible` conditions). With `accountActions.resetPassword` the account page offers a "Change password" row that opens the reset-password request page with the signed-in address; Back returns to the account page. Without a known address the row is left out.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: app texts win over the server's
detail: `translations` of `KumikoNativeRoot` and `KumikoNativeApp` now come before the texts in the server's schema, so an app can word single keys differently, e.g. without a plan upgrade prompt. Before, the server's text won.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: a list tap opens the entity's own detail page
detail: In a native entityList whose entity has a screen with `detailFor`, tapping a row with actions now opens that screen, as on the web. Before, rows with actions always opened the page drawn from the row's columns. The actions stay in the swipe, the hold menu (iPhone) and the dots (Android). Lists with a `rowClick` action are unchanged.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: long texts and status colors in list rows
detail: A native list row that opens nothing shows its `multiline` columns in full below the subtitle instead of cut off, and a column with `renderer: { format: "enumOption", tones }` now colors the row's tile, as it draws a pill on the web.
-->
