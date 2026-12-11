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
