---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native sign-in can wear the app's brand, and the account page changes the password in place.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native sign-in in the app's brand, change password in the app
detail: The new signInBrand prop of the native root (a logo or wordmark) switches the sign-in, sign-up, password link and second factor to a brand card; without it nothing changes. signInBackdrop puts a decoration behind that card. The native theme gains brand and brandForeground, the app's own main colour even when the system accent takes primary. "Change password" on the account page now asks for the current and the new password and changes it right there; "Forgot password?" still sends the mailed link.
-->
