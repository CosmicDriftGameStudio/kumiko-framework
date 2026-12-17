---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
---

A mail can link to the sign-in page with the address already filled in and a campaign label: the page pre-fills the field, the person sends the link with one click, and the server records who asked for it and from which source.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: The login-link page takes the address and a source from its URL
detail: `/login/link?src=<label>#email=<address>` fills the address field (the fragment never reaches a server; `?email=` works as a fallback for mail clients that drop fragments) and nothing is sent until the person clicks. `src` (letters, digits, `.`, `_`, `-`, up to 64) travels with the request as `source`; any other value is dropped and the mail still goes out. With the `loginLink` option each mailed link appends the event `auth-email-password:event:login-link-requested` (`LOGIN_LINK_REQUESTED_EVENT_QN`, `{ userId, source? }`, no address) for active accounts only, so an app can project it. `isLoginLinkSource` and `LOGIN_LINK_SOURCE_PATTERN` are exported from `@cosmicdrift/kumiko-framework/utils`.
migration: None.
-->
