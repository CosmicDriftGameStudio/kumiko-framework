---
status: reference
verified: 2026-12-12
evidence: "packages/bundled-features/src/auth-passkey/web/static-login.ts, passkey-signin-core.ts, auth-email-password/web/static-login.ts (mfaChallengeFactor, resendMfaEmailCode) and their tests; packages/bundled-features/src/shared/email-login-code.ts; auth-email-password/handlers/request-login-code.write.ts, login-with-code.write.ts; auth-mfa/handlers/enable-email-*.write.ts, email-challenge.write.ts; auth-passkey/feature.ts; packages/framework/src/api/auth-routes-login-code.ts, auth-routes-passkey.ts; integration tests login-with-code, email-factor, passkey"
---

# Login methods: password, code by mail, passkey

An app picks its login methods when it wires the auth features. There is no tenant setting for this: the developer decides once, in code, and the routes, screens and boot checks follow from the features that are mounted.

| Method | Feature option | What the user does |
| --- | --- | --- |
| Password | `loginMethods: ["password"]` (default) | email and password |
| Code by mail | `loginMethods: ["code"]` or `["password", "code"]` | email, then the 6-digit code from the mail or a click on its link |
| Passkey | mount `createAuthPasskeyFeature` | Face ID, Touch ID, Windows Hello or a security key |
| Second factor | `createAuthMfaFeature({ factors })` | authenticator app (`"totp"`) or a code by mail (`"email"`) |

```ts illustration source="samples/recipes/auth-login-methods/src/login-methods.ts"
import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  createAuthMfaFeature,
  mfaStatusCheckerFromFeature,
  mfaVerifierFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { createAuthPasskeyFeature } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";

const secondFactor = createAuthMfaFeature({ issuer: "Example", factors: ["totp"] });

export const loginFeatures = [
  createAuthEmailPasswordFeature({
    loginMethods: ["password", "code"],
    loginCode: { appUrl: "https://app.example.eu/login" }, // optional: link next to the code
    mfaStatusChecker: mfaStatusCheckerFromFeature(secondFactor), // asks for the second factor at login
  }),
  secondFactor,
  createAuthPasskeyFeature({
    rpId: "app.example.eu",
    rpName: "Example",
    origins: ["https://app.example.eu"],
    mfaVerifier: mfaVerifierFromFeature(secondFactor), // and before a passkey is added
  }),
];
```

## Code by mail

`POST /api/auth/request-login-code` with `{ email }` answers `{ requestId }`, whether or not the address has an account; only an existing account gets a mail. `POST /api/auth/login-with-code` with `{ requestId, code }` answers like the password login: a session cookie, an MFA challenge or an MFA setup requirement.

- A code is 6 digits, valid for 10 minutes, usable once. After 5 wrong attempts it is burned. Redis stores only a hash.
- The code is checked against its `requestId`, never looked up on its own: 6 digits are too few to be unique, and a global lookup would let a guesser hit any user's code.
- Requests are throttled per IP, like password reset mails, plus the per-address limits below.
- No hard lockout (it would let anyone lock a victim out). An account with 10 or more wrong codes in 24 h is "under attack": every `requestId` then allows one guess instead of 5. A correct code resets this. Requesting codes is limited to 3 per 15 minutes per address and IP, and 10 per hour per address. An IP that completed a sign-in to the account in the last 30 days (up to 20 per account, stored as hashes in Redis) is exempt from the hourly limit per address, so strangers spreading requests over many IPs cannot lock the owner of a passwordless app out. The mail link carries the `requestId` in the query and the code in the fragment; the form pre-fills the code only when this browser started that request, otherwise it takes the `requestId` and leaves the field empty.
- The code proves the mailbox. For an account whose address is already confirmed the login runs the usual gates, and a user with an authenticator app is asked for it after the code. For an account whose address was never confirmed, someone else may have registered it with a password of their own and set up a TOTP or passkey, so the code login claims the account instead: in one transaction it marks the address confirmed, deletes the password, revokes every session and access token and removes all TOTP, e-mail-code and passkey rows of that user. Then it signs the mailbox owner in without an MFA step. The same holds for `invite-accept-with-login` in a passwordless app.
- Without `"password"` in `loginMethods` the app is passwordless: signup and invites create accounts without a password, and the password handlers (reset, change, initial password) are not registered. Options that only make sense with a password, such as `passwordReset` or `accountLockout`, are a boot error in that case. An existing account with a password keeps working through the code.

Apps with their own login flow use the building block directly:

```ts illustration
import { createEmailLoginCodeStore } from "@cosmicdrift/kumiko-bundled-features/shared/email-login-code";

const codes = createEmailLoginCodeStore({ purpose: "game-login" });
const { requestId, code } = await codes.issue(redis, playerId); // mail the code, return requestId
const result = await codes.verify(redis, requestId, typedCode); // { ok: true, subject } or { ok: false, reason }
```

## Second factor by mail

With `factors` containing `"email"`, a user chooses between the authenticator app and a code by mail; one factor is active at a time. Enabling the mail factor is confirmed with a code sent to the account address. At login the code is sent with the challenge, and the verify screen offers a new code.

The mail factor protects against a leaked password, not against a taken-over mailbox. It has no recovery codes, because whoever loses the mailbox cannot reset the password either. `loginMethods` with `"code"` together with the `"email"` factor is a boot error: both would rely on the same mailbox, which is one factor, not two.

Creating a personal access token asks for no password or code of its own: it needs a sign-in from the last five minutes, and the normal sign-in (with this factor, or with a passkey) opens over the form when it is older. Adding a passkey supports the mailed code. A factor enrolled in any tenant of the user confirms a passkey registration, because a passkey signs in without a second factor.

## Passkeys

A passkey login requires user verification (PIN or biometrics on the device) and therefore counts as two factors: it skips the MFA challenge and satisfies `requiredPolicy`. Passkeys belong to the user, not to a tenant; after the login the tenant is chosen the same way as after a password login.

- Routes: `POST /api/auth/passkey/login-options` and `POST /api/auth/passkey/login-verify`. Registration, rename and delete are signed-in handlers of the feature.
- `rpId` must be the host of every origin or a parent domain of it; `rpId: "localhost"` fits only origins on exactly `localhost` (browsers reject it for `app.localhost`, so use `rpId: "app.localhost"` there); origins must be https except `localhost` and `*.localhost`, which browsers treat as secure contexts (`http://app.localhost:4000` works, `http://app.example.eu` does not).
- Credential ID and public key are marked sensitive and never leave through webhooks.
- The browser side uses the native WebAuthn API (`PublicKeyCredential.parseCreationOptionsFromJSON` and friends) through `registerPasskey`, `signInWithPasskey` and `isPasskeySupported` from `auth-passkey/web`. Native apps are not covered yet.
- With `composeAuthStack({ passkey: { rpId, rpName, origins } })` the stack mounts the feature and adds the passkey panels to the account security page. On the client, add `authPasskeyClient()` to the client features: it registers the account screens and puts the "Sign in with passkey" button and the browser's passkey autofill on the login screen. Apps that compose features by hand pass the feature to `createAccountSecurityFeature({ authPasskey })`.

## Static login pages

A login page that is a plain script on a static site (no React) uses the DOM-free entries instead of the web barrels: `auth-email-password/static-login` for password and second factor, `auth-passkey/static-login` for passkeys. Both import only pure modules.

- Show the passkey button only when `isPasskeySupported()` is true. `signInWithPasskey()` answers like `loginWithPassword` (`success` with an optional `landingPath`, or `failure` with a `reason` and, on a rate limit, `retryAfterSeconds`) plus `{ kind: "cancelled" }` when the user dismisses the dialog; treat `cancelled` as no error. Pass `{ conditional: true, signal }` for browser autofill.
- A `mfa-challenge` result carries a `challengeToken`. `mfaChallengeFactor(token)` answers `"totp"` or `"email"`, or `undefined` on any failure: then keep a neutral text that fits both. For `"email"`, offer "Send code again" with `resendMfaEmailCode(token)`; on `resent`, continue with the returned `challengeToken` and show `maskedEmail`. Entering the code uses `verifyMfaCode` for both factors.

## What the screens derive

The login screen, signup completion, invite acceptance and the password section of the profile read `login-options` and show only the methods that are mounted: no password fields in a passwordless app, a code form when `"code"` is on, a passkey button when auth-passkey is mounted and the browser supports it. The MFA verify and setup screens read the active factor from the challenge and the offered factors from `mfa-options`. None of this needs a second setting on the client.

## Credential revocation

Enabling or disabling the mail factor and deleting a passkey revoke the user's other sessions and access tokens in the same transaction, like the TOTP changes. Adding a passkey does not: it needs a confirmed address and a fresh confirmation, and sends an "a new passkey was added" mail. The confirmation is the current password if the account has one, plus the current MFA code if the user has one; an account with neither (a passwordless account without a second factor) confirms with a 6-digit code mailed to its address (`register-code-request`, same "under attack" limit as the code login). The passkey panel asks for exactly what applies. auth-passkey requires the delivery feature. `createAuthPasskeyFeature` takes `mfaVerifier` for the code check; `composeAuthStack` wires it from auth-mfa.

Every such revoke (and every claim) also stamps a per-user credentials epoch in Redis. Setup, pre-auth and challenge tokens, passkey ceremonies and logins that started before the stamp are refused, so a token an attacker minted earlier does not survive the change. The epoch is stamped inside the transaction and again right after the commit, so a sign-in that read the old state just before the commit cannot mint a session afterwards.
