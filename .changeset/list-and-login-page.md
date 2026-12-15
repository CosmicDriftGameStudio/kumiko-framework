---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

List screens can carry a notice, link params set list filters, a floating "New" button no longer covers the end of a native list, and the login-link page tells the recipient where they are.

An `entityList` or `projectionList` takes `notice: { text, tone?, link? }`: a full-width note above the table (info or warn, optional link to a screen), drawn through the Banner primitive on web and native. A link `params` entry that is named like a filter of the target list opens that list with the filter set; it shows as a normal filter and can be removed, and params that name no filter are ignored. Only the list the URL opens does this, not one embedded in another screen. On Android the list content keeps room below its last row for the floating button, also when the list has no card frame. On web, `FloatingAction` (renderer/web) draws a phone-only fixed button, and while it or any element with `data-floating-action` is mounted, `<main>` keeps room below its content on phone widths.

For the login-link page the new public route `POST /api/auth/login-link-info` (served by the system-only query `auth-email-password:query:login-link-info`; the shared boot wires it whenever the auth feature has the `loginLink` option, so an app passes nothing; only a hand-built `authConfig` outside the shared boot sets `loginLink.infoHandler: AuthQueries.loginLinkInfo`; it is limited per IP through `loginRateLimit`, and when it fails the page falls back to the plain sign-in button) reads a link without using it: app name, the account's tenant or display name, the validity and a state. Unknown, used, expired, revoked and blocked cases look the same from outside; only an ended link of an active account returns a masked address ("d***@a***.es"), never the clear text. `request-login-link` also accepts `{ token }` and mails a fresh link to the address behind the dead link, with the same answer for every token and its own rate limits. The page shows "Entras como <name>", a reason line (`loginLink.reasonKey`, default `auth.loginLink.reason`), one large sign-in button and the validity, and offers "Email me a new link" for an ended one. A used link leaves a trace for 14 days so the page can tell "used" from "never existed" internally.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Login-link page names the app and account, offers a new link in one tap
detail: The page reads the link without using it and shows the app, the account and the validity. An ended link offers to send a new one to the same address, shown masked, without typing it. Lists gain a `notice` above the table and read link params named like a filter as set filters.
migration: None for the login page; set `loginLink.reasonKey` to change the reason sentence. `loginLink.tokenTtlMinutes` is capped at 90 days. To keep the end of a list clear of the floating "New" button on web, render it with `FloatingAction` or put `data-floating-action` on the element; `<main>` then keeps room below its content on phones. A plain search param named like a filter of the routed list now sets that filter and leaves the URL; a list embedded in another screen leaves the params alone. Checked against publicstatus, solon, money-horse, show-pony, kumiko-studio and offlot-app: none reads a plain param on a list screen.
-->
