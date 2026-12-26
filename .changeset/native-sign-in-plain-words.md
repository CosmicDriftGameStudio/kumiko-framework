---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The native sign-in screens say what to do next.

- A locked account is recognised by the response key and shows the wait in minutes when the server sends it, plus the unlock link.
- The second step names the method of the account; a mailed code shows the masked address and can be sent again.
- Every password field has a button that shows the typed characters; a failed attempt marks the field and keeps the input.
- Changing the password says that this device gets no notifications until the next sign-in.
- Phrases in the sign-up sentence that name a legal page are tappable.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Native sign-in names the lock wait, the second factor and the next step
detail: No app change needed. Legal pages in the sign-up sentence become tappable when the sentence uses the same words as the link labels.
-->
