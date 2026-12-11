---
"@cosmicdrift/kumiko-renderer": patch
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
title: Native: hide screens from the menu, detail page from dashboard rows, letter headings from ten rows
detail: `KumikoNativeRoot` and `KumikoNativeApp` take `hiddenScreens` (qualified screen names): those entries and groups left empty vanish from the start page menu, the search and the plus menu; display only, no access rule. A row of a dashboard list panel whose `rowLink` points to an entityEdit screen opens the read-only detail page when the entity has one, like a tap in the list. Native lists show letter headings only from ten rows.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native: field section actions and change password on the account page
detail: The `actions` of a projectionDetail field section are drawn natively under its fields, like the screen actions (danger in red, confirmation dialog, `visible` conditions). With `accountActions.resetPassword` the account page offers a "Change password" row that opens the reset-password request page with the signed-in address; Back returns to the account page. Without a known address the row is left out.
-->
