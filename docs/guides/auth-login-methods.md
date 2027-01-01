---
status: reference
verified: 2026-12-31
evidence: "packages/bundled-features/src/auth-passkey/web/static-login.ts, passkey-signin-core.ts, auth-email-password/web/static-login.ts (mfaChallengeFactor, resendMfaEmailCode) and their tests; packages/bundled-features/src/shared/email-login-code.ts; auth-email-password/handlers/request-login-code.write.ts, login-with-code.write.ts; auth-mfa/handlers/enable-email-*.write.ts, email-challenge.write.ts; auth-passkey/feature.ts; packages/framework/src/api/auth-routes-login-code.ts, auth-routes-passkey.ts; integration tests login-with-code, email-factor, passkey"
---

# Login methods

Users can sign in with a password, a code by mail or a passkey. You list the methods in code, and the login screen shows exactly those.

```ts illustration {6}
// bin/server.ts
await runDevApp({
  mail: { transport: "inmemory" }, // dev only: no mail leaves your machine
  auth: {
    // keep your admin account here
    loginMethods: ["password", "code"],
  },
  // keep your other options
});
```

This is an excerpt; see the [whole file](#server-file). Run `bun dev` and open `http://localhost:4173` signed out: the login screen now has "Email me a sign-in code". Without the `mail` line the app does not start.

With `inmemory` the mail with the code only sits in the server's memory. Read it inside that process with `getInbox(tenantId)` from `@cosmicdrift/kumiko-bundled-features/mail-transport-inmemory`, or use `smtp-env` with a local mail server.

## Send the code by mail

In `bin/main.ts`, pass this to `runProdApp`:

```ts illustration {2}
// bin/main.ts, inside runProdApp
mail: { transport: "smtp-env" },
auth: { /* keep your admin account */ loginMethods: ["password", "code"] },
```

Set `SMTP_HOST`, and if your server asks for them `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`.

## Pick your methods

| You want | You write | Your users |
| --- | --- | --- |
| Password | nothing, it is the default | type e-mail and password |
| No passwords at all | `loginMethods: ["code"]` | type the 6-digit code from the mail |
| Both | `loginMethods: ["password", "code"]` | choose |
| Passkey | [add passkeys](#add-passkeys) | use Face ID, Touch ID, Windows Hello or a security key |
| Second step | [add a second step](#add-a-second-step) | confirm with an authenticator app or a code by mail |

Optional: `auth.loginCode: { appUrl: "https://app.example.eu/login" }` adds a link next to the code.

## Add passkeys

```ts illustration {7,9}
// src/run-config.ts
import { createAuthPasskeyFeature } from "@cosmicdrift/kumiko-bundled-features/auth-passkey";

export const APP_FEATURES = [
  // keep your features, including createDeliveryFeature()
  createAuthPasskeyFeature({
    rpId: "app.example.eu", // your domain
    rpName: "Example",
    origins: ["https://app.example.eu"], // where your app runs
  }),
] as const;
```

In `src/client.tsx`, add `authPasskeyClient()` from `@cosmicdrift/kumiko-bundled-features/auth-passkey/web` to `clientFeatures`. The login screen then shows "Sign in with a passkey":

![Sign-in screen with e-mail, password and a button to sign in with a passkey](https://docs.kumiko.rocks/screenshots/native/login/web.png)

## Add a second step

Add `createAuthMfaFeature({ issuer: "Example", factors: ["totp"] })` from `@cosmicdrift/kumiko-bundled-features/auth-mfa` to `APP_FEATURES`. `"totp"` is an authenticator app, `"email"` a code by mail. `"email"` cannot be combined with `loginMethods: "code"`: the app does not start.

With passkeys, connect the two, otherwise the app does not start either:

```ts illustration {11}
// src/run-config.ts
import { createAuthMfaFeature, mfaVerifierFromFeature } from "@cosmicdrift/kumiko-bundled-features/auth-mfa";

const secondFactor = createAuthMfaFeature({ issuer: "Example", factors: ["totp"] });

export const APP_FEATURES = [
  // keep your features
  secondFactor,
  createAuthPasskeyFeature({
    // keep rpId, rpName and origins
    mfaVerifier: mfaVerifierFromFeature(secondFactor),
  }),
] as const;
```

[Two-step sign-in](https://docs.kumiko.rocks/en/guides/auth-mfa-setup/) shows the setup from start to finish.

## Let a group join with one link

Invitations go to one address each. To hand one link to a whole group, mount `createAuthJoinLinkFeature({ hmacSecret })` (from `@cosmicdrift/kumiko-bundled-features/auth-join-link`) next to auth-email-password with its `invite` option, and configure `anonymousAccess`. An app that mounts the tenant feature itself also sets `createTenantFeature({ joinLink: true })`. An administrator creates the link on the team screen. Whoever opens `/join` enters a name and an email address, and "let in" sends that person an ordinary invitation. The link never carries an administrator role, and "new link" or "switch off" ends the old one at once. Which other roles the link may hand out follows the `invite` option (`canAssignRole`, `additionalAssignableRoles`). The name from the request becomes the display name of the account the invitation creates; an existing account keeps its own.

## Details

<a id="server-file"></a>

<details>
<summary>The whole file bin/server.ts of a Quickstart app</summary>

```ts illustration
import { runDevApp } from "@cosmicdrift/kumiko-dev-server";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import appConfig from "../kumiko.config";
import { APP_FEATURES } from "../src/run-config";
import { seedDemoTasks } from "../src/seed";

const DEFAULT_TENANT_ID = "ef484009-e749-4e74-9e6b-0000c011a677" as TenantId; // keep your id

await runDevApp({
  features: APP_FEATURES,
  ...(appConfig.validateBootOptions && { validateBootOptions: appConfig.validateBootOptions }),
  welcomeBanner: true,
  clientEntry: "./src/client.tsx",
  seeds: [seedDemoTasks],
  mail: { transport: "inmemory" },
  auth: {
    loginMethods: ["password", "code"],
    admin: {
      email: "admin@my-app.local",
      password: "changeme",
      displayName: "Admin",
      memberships: [
        { tenantId: DEFAULT_TENANT_ID, tenantKey: "my-app", tenantName: "my-app", roles: ["TenantAdmin"] },
      ],
    },
  },
});
```

</details>

<details>
<summary>Second step in a login feature you create yourself</summary>

`runDevApp` and `runProdApp` with `auth` connect it to the login. Only if you create the login feature yourself, pass `mfaStatusChecker`. Without it the app does not start:

```ts illustration {4}
const secondFactor = createAuthMfaFeature({ issuer: "Example", factors: ["totp"] });
createAuthEmailPasswordFeature({
  loginMethods: ["password", "code"],
  mfaStatusChecker: mfaStatusCheckerFromFeature(secondFactor),
});
```

The imports are `mfaStatusCheckerFromFeature` and `createAuthMfaFeature` from `.../auth-mfa`, and `createAuthEmailPasswordFeature` from `.../auth-email-password`.

</details>

<a id="code-by-mail"></a>

<details>
<summary>Code by mail: routes, limits and protection against guessing</summary>

`POST /api/auth/request-login-code` with `{ email }` answers `{ requestId }`, whether or not the address has an account; only an existing account gets a mail. `POST /api/auth/login-with-code` with `{ requestId, code }` answers like the password login: a session cookie, an MFA challenge or an MFA setup requirement.

- A code is 6 digits, valid for 10 minutes, usable once. After 5 wrong attempts it is burned. Redis stores only a hash.
- The code is checked against its `requestId`, never looked up on its own: 6 digits are too few to be unique, and a global lookup would let a guesser hit any user's code.
- Requests are throttled per IP, like password reset mails, plus the per-address limits below.
- No hard lockout (it would let anyone lock a victim out). An account with 10 or more wrong codes in 24 h is "under attack": every `requestId` then allows one guess instead of 5. A correct code resets this. Requesting codes is limited to 3 per 15 minutes per address and IP, and 10 per hour per address. An IP that completed a sign-in to the account in the last 30 days (up to 20 per account, stored as hashes in Redis) is exempt from the hourly limit per address, so strangers spreading requests over many IPs cannot lock the owner of a passwordless app out. The mail link carries the `requestId` in the query and the code in the fragment; the form pre-fills the code only when this browser started that request, otherwise it takes the `requestId` and leaves the field empty.
- The code proves the mailbox. For an account whose address is already confirmed the login runs the usual gates, and a user with an authenticator app is asked for it after the code. For an account whose address was never confirmed, someone else may have registered it with a password of their own and set up a TOTP or passkey, so the code login claims the account instead: in one transaction it marks the address confirmed, deletes the password, revokes every session and access token and removes all TOTP, e-mail-code and passkey rows of that user. Then it signs the mailbox owner in without an MFA step. The same holds for `invite-accept-with-login` in a passwordless app.
- Without `"password"` in `loginMethods` the app is passwordless: signup and invites create accounts without a password, and the password handlers (reset, change, initial password) are not registered. Options that only make sense with a password, such as `passwordReset` or `accountLockout`, are a boot error in that case. An existing account with a password keeps working through the code.

</details>

<details>
<summary>Code by mail in your own login flow</summary>

Apps with their own login flow use the building block directly:

```ts illustration
import { createEmailLoginCodeStore } from "@cosmicdrift/kumiko-bundled-features/shared/email-login-code";

const codes = createEmailLoginCodeStore({ purpose: "game-login" });
const { requestId, code } = await codes.issue(redis, playerId); // mail the code, return requestId
const result = await codes.verify(redis, requestId, typedCode); // { ok: true, subject } or { ok: false, reason }
```

</details>

<a id="second-factor-by-mail"></a>

<details>
<summary>Second step by mail: what it protects against</summary>

With `factors` containing `"email"`, a user chooses between the authenticator app and a code by mail; one factor is active at a time. Enabling the mail factor is confirmed with a code sent to the account address. At login the code is sent with the challenge, and the verify screen offers a new code.

The mail factor protects against a leaked password, not against a taken-over mailbox. It has no recovery codes, because whoever loses the mailbox cannot reset the password either. `loginMethods` with `"code"` together with the `"email"` factor is a boot error: both would rely on the same mailbox, which is one factor, not two.

Creating a personal access token asks for no password or code of its own: it needs a sign-in from the last five minutes, and the normal sign-in (with this factor, or with a passkey) opens over the form when it is older. Adding a passkey supports the mailed code. A factor enrolled in any tenant of the user confirms a passkey registration, because a passkey signs in without a second factor.

</details>

<a id="passkeys"></a>

<details>
<summary>Passkeys: routes, domains and browser functions</summary>

A passkey login requires user verification (PIN or biometrics on the device) and therefore counts as two factors: it skips the MFA challenge and satisfies `requiredPolicy`. Passkeys belong to the user, not to a tenant; after the login the tenant is chosen the same way as after a password login.

- Routes: `POST /api/auth/passkey/login-options` and `POST /api/auth/passkey/login-verify`. Registration, rename and delete are signed-in handlers of the feature.
- `rpId` must be the host of every origin or a parent domain of it; `rpId: "localhost"` fits only origins on exactly `localhost` (browsers reject it for `app.localhost`, so use `rpId: "app.localhost"` there); origins must be https except `localhost` and `*.localhost`, which browsers treat as secure contexts (`http://app.localhost:4000` works, `http://app.example.eu` does not).
- Credential ID and public key are marked sensitive and never leave through webhooks.
- The browser side uses the native WebAuthn API (`PublicKeyCredential.parseCreationOptionsFromJSON` and friends) through `registerPasskey`, `signInWithPasskey` and `isPasskeySupported` from `auth-passkey/web`. Native apps are not covered yet.
- With `composeAuthStack({ passkey: { rpId, rpName, origins } })` the stack mounts the feature and adds the passkey panels to the account security page. On the client, add `authPasskeyClient()` to the client features: it registers the account screens and puts the "Sign in with passkey" button and the browser's passkey autofill on the login screen. Apps that compose features by hand pass the feature to `createAccountSecurityFeature({ authPasskey })`.

</details>

<a id="static-login-pages"></a>

<details>
<summary>A login page without React</summary>

A login page that is a plain script on a static site (no React) uses the DOM-free entries instead of the web barrels: `auth-email-password/static-login` for password and second factor, `auth-passkey/static-login` for passkeys. Both import only pure modules.

- Show the passkey button only when `isPasskeySupported()` is true. `signInWithPasskey()` answers like `loginWithPassword` (`success` with an optional `landingPath`, or `failure` with a `reason` and, on a rate limit, `retryAfterSeconds`) plus `{ kind: "cancelled" }` when the user dismisses the dialog; treat `cancelled` as no error. Pass `{ conditional: true, signal }` for browser autofill.
- A `mfa-challenge` result carries a `challengeToken`. `mfaChallengeFactor(token)` answers `"totp"` or `"email"`, or `undefined` on any failure: then keep a neutral text that fits both. For `"email"`, offer "Send code again" with `resendMfaEmailCode(token)`; on `resent`, continue with the returned `challengeToken` and show `maskedEmail`. Entering the code uses `verifyMfaCode` for both factors.

</details>

<a id="what-the-screens-derive"></a>

<details>
<summary>How the screens know which methods to show</summary>

The login screen, signup completion, invite acceptance and the password section of the profile read `login-options` and show only the methods that are mounted: no password fields in a passwordless app, a code form when `"code"` is on, a passkey button when auth-passkey is mounted and the browser supports it. The MFA verify and setup screens read the active factor from the challenge and the offered factors from `mfa-options`. None of this needs a second setting on the client.

</details>

<a id="credential-revocation"></a>

<details>
<summary>Which changes sign the user out everywhere</summary>

Enabling or disabling the mail factor and deleting a passkey revoke the user's other sessions and access tokens in the same transaction, like the TOTP changes. Adding a passkey does not: it needs a confirmed address and a fresh confirmation, and sends an "a new passkey was added" mail. The confirmation is the current password if the account has one, plus the current MFA code if the user has one; an account with neither (a passwordless account without a second factor) confirms with a 6-digit code mailed to its address (`register-code-request`, same "under attack" limit as the code login). The passkey panel asks for exactly what applies. auth-passkey requires the delivery feature. `createAuthPasskeyFeature` takes `mfaVerifier` for the code check; `composeAuthStack` wires it from auth-mfa.

Every such revoke (and every claim) also stamps a per-user credentials epoch in Redis. Setup, pre-auth and challenge tokens, passkey ceremonies and logins that started before the stamp are refused, so a token an attacker minted earlier does not survive the change. The epoch is stamped inside the transaction and again right after the commit, so a sign-in that read the old state just before the commit cannot mint a session afterwards.

</details>
