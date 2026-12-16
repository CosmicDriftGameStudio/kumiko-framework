---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

`/login/link` opened without a token is a page to sign in by email, no longer a message about a dead link.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: The login link page works as an entry page
detail: Opened without a token, `/login/link` says "Sign in by email" and offers to send a link, so a mail or a page can point accounts without a password there. With a used or expired token it still says that the link is no longer valid. Apps with their own translations add `auth.loginLink.requestTitle`, `requestIntro`, `requestSubmit` and `requestSuccessBody`.
-->
