# Sample: Auth login methods (code by mail, passkey)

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

## Your own code flow

`src/feature.ts` defines the feature `sensitive-action`. `request-confirmation` issues a code for the signed-in user with `createEmailLoginCodeStore({ purpose })` and hands it to a `deliverCode` callback (your mail, SMS or push). `confirm` verifies `requestId` + `code`. The store returns the `subject` it issued the code for, so the handler checks that it is the caller. A code works once, expires after 10 minutes and is burned after 5 wrong attempts. The store keeps only a hash in Redis.

## Tests

- **Code login:** request a code, read it from the in-memory mail transport, sign in and get a session cookie; a wrong code is rejected; the password route is absent.
- **Passkey:** a passwordless account confirms adding one with a code mailed to its confirmed address, registers with a software authenticator, then signs in with the assertion.
- **Own flow:** the code confirms once, and not for another user.
