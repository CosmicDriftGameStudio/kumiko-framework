---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-samples": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

`createAuthEmailPasswordFeature({ loginLink })`, or `auth: { loginLink }` in `runProdApp` and `runDevApp`, lets an app issue passwordless sign-in links for accounts it created itself.

The system-only `issue-login-link` returns a finished URL and sends no mail, so the app delivers it through its own provider. `login-with-link` (through `POST /api/auth/session-exchange`, method `login-link`) signs in once and until expiry with the same cookies as a password login; unknown, used, expired and blocked cases all fail as `invalid_login_link`. `request-login-link` (`POST /api/auth/request-login-link`) mails a fresh link and answers the same for every address. The server wires the request route, the exchange method and the 422 itself from the option; the app passes nothing else. Next to auth-mfa the link boots and runs the `mfaStatusChecker`: an account with a second factor due gets no session and the same `invalid_login_link`. The default auth pages route `/login/link` to a screen that shows a sign-in button, redeems the link only on that click (mail scanners that open the page cannot burn it) and falls back to a request form.

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: Passwordless sign-in links for accounts the app created
detail: With the `loginLink` option (`auth: { loginLink }` in `runProdApp` and `runDevApp`) an app issues a one-time link per account (`issue-login-link`, system only, no mail) and sends it itself; the recipient is signed in on click and lands on the configured path. An expired link leads to a form that mails a new one without revealing whether the address exists.
migration: None.
-->

<!-- kumiko-changes
feature: auth-email-password
type: breaking
title: AuthPaths has a loginLink entry
detail: `AuthPaths` and `DEFAULT_AUTH_PATHS` carry the page of the sign-in link, `loginLink`, default `/login/link`. A hand-written object typed as `AuthPaths` no longer compiles without it, whether the app uses the `loginLink` option or not.
affects: AuthPaths, DEFAULT_AUTH_PATHS
migration: Build the paths with `makeAuthPaths({ ... })`, or add `loginLink` to your own object. An app that lists its public paths itself (an ingress or app-paths file) adds `/login/link`.
-->
