# Passkey and email code login example

<!-- show: src/login-methods.ts#methods -->
<!-- show: src/login-methods.ts#passkey -->
<!-- show: src/join-link.ts#join-link -->

**I want to choose how users sign in: a passwordless code by mail, a passkey, or both, and reuse the code building block for my own confirmation flow.**

## What this shows

The login methods are picked once, in code, when the auth features are wired. There is no tenant setting: routes, screens and boot checks follow from what is mounted. This sample mounts `createAuthEmailPasswordFeature({ loginMethods: ["code"] })` (passwordless) next to `createAuthPasskeyFeature(...)`, and adds a small app-owned feature that confirms a sensitive action with `createEmailLoginCodeStore`.

## What to copy into your app

```ts illustration
createAuthEmailPasswordFeature({
  loginMethods: ["code"], // ["password", "code"] keeps passwords too
  loginCode: { appUrl: "https://app.example.eu/login" }, // optional: link next to the code
});
createAuthPasskeyFeature({
  rpId: "app.example.eu",
  rpName: "Example",
  origins: ["https://app.example.eu"],
});

buildServer({
  // ...
  auth: {
    membershipQuery: "tenant:query:memberships",
    loginErrorStatusMap: { [AuthErrors.invalidLoginCode]: 422 },
    loginCode: {
      requestHandler: AuthHandlers.requestLoginCode,
      loginHandler: AuthHandlers.loginWithCode,
    },
    passkey: {
      optionsHandler: AuthPasskeyHandlers.loginOptions,
      verifyHandler: AuthPasskeyHandlers.loginVerify,
    },
  },
});
```

Apps built through `composeAuthStack` pass `loginMethods` and `passkey` there and get this wiring for free. Code login mails through the `delivery` feature, so mount `delivery` and a mail channel as in the delivery-notifications sample.

## The routes

- `POST /api/auth/request-login-code` with `{ email }` answers `{ requestId }` whether or not the address has an account; only an existing account gets a mail.
- `POST /api/auth/login-with-code` with `{ requestId, code }` answers like the password login: session cookie, MFA challenge or MFA setup requirement.
- `POST /api/auth/passkey/login-options` and `/login-verify` run the WebAuthn sign-in. A passkey login counts as two factors and skips the MFA challenge.
- Without `"password"` in `loginMethods`, `POST /api/auth/login` does not exist.

## Sign-in links for accounts the app created itself

An app that creates accounts from outside (an import, a CRM) can give each one a passwordless link and send it through its own mail provider.

```ts illustration
createAuthEmailPasswordFeature({
  loginLink: {
    appUrl: "https://app.example.eu/login/link", // page that mounts the login-link screen
    landingPath: "/offers", // where the click lands
    tokenTtlMinutes: 7 * 24 * 60, // default: 7 days
    // reasonKey: "shop:loginLink.reason", // why the visitor is here; its text belongs in a
    // ClientFeatureDefinition's `translations`, texts from r.translations load only after sign-in
  },
});

// With runProdApp or runDevApp the same block goes into `auth: { loginLink: { ... } }`.
// Nothing else to wire: the server mounts POST /api/auth/request-login-link and the
// session-exchange method "login-link", and maps a dead link to 422 `invalid_login_link`.

// app code, system identity: returns { url, expiresAt }; no mail is sent
const { url } = await dispatch.write(AuthHandlers.issueLoginLink, { userId }, systemUser);
```

- `issue-login-link` is for the system identity only (not even SystemAdmin) and is never an agent tool. A newer issued link for the same account replaces the older issued one; a link the user asks for never replaces an issued one.
- The link is a 256-bit random token; only its hash is stored. It works once and until its expiry; unknown, used, expired and blocked-account cases all answer the same `invalid_login_link`.
- `login-with-link` runs through `POST /api/auth/session-exchange` with `method: "login-link"` and answers like the password login (cookies, CSRF, `landingPath`).
- Next to auth-mfa it boots, and it runs the `mfaStatusChecker`: an account with a second factor due (or still to be set up) gets no session from a link and the same `invalid_login_link`; it signs in through the normal login. Accounts without MFA sign in by link as usual.
- `request-login-link` (`{ email }`) answers the same for known and unknown addresses and mails a fresh link, valid at most an hour, only to an active account. The default auth pages route `/login/link` to the screen: it redeems the link when the person clicks its sign-in button (mail scanners that open the page cannot burn it) and, if that fails, shows one sentence and an email field for a new link.
- `POST /api/auth/login-link-info` (`{ token }`) lets the login-link page greet the person before the click: it answers `valid` with the account name and expiry, or `expired` (unknown, used, expired and blocked look the same; a used link may show a masked address). It never consumes the link and is rate limited per IP; the server mounts it with the link feature.
- A mailed link only works for the address it went to; if the account's address changes, it is dead. Revoking the account's credentials (password reset, claim) kills every open link, issued or mailed.
- Mail scanners that open links before the user can use the link up; the user then asks for a new one on the same page.

## One invite link for a group

`src/join-link.ts` mounts `createAuthJoinLinkFeature({ hmacSecret })` next to the `invite` option. Also set `createTenantFeature({ joinLink: true })` and configure `anonymousAccess`. An administrator creates the link on the team screen, people ask through it with name and email, and "let in" mails each of them an ordinary invitation. With `"code"` next to `"password"` they accept it without choosing a password.

## Your own code flow

`src/feature.ts` defines the feature `sensitive-action`. `request-confirmation` issues a code for the signed-in user with `createEmailLoginCodeStore({ purpose })` and hands it to a `deliverCode` callback (your mail, SMS or push). `confirm` verifies `requestId` + `code`. The store returns the `subject` it issued the code for, so the handler checks that it is the caller. A code works once, expires after 10 minutes and is burned after 5 wrong attempts. The store keeps only a hash in Redis.

## Tests

- **Code login:** request a code, read it from the in-memory mail transport, sign in and get a session cookie; a wrong code is rejected; the password route is absent.
- **Passkey:** a passwordless account confirms adding one with a code mailed to its confirmed address, registers with a software authenticator, then signs in with the assertion.
- **Join link:** an administrator creates the link, a person without an account asks through it, is let in and gets the invitation mail.
- **Own flow:** the code confirms once, and not for another user.
