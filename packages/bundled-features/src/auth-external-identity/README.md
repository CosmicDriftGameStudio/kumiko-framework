# auth-external-identity

Sign-in with Apple and Google for native apps, plus optional guest accounts.

The app runs the provider's native sign-in, then posts the identity token to the
session-exchange route. The feature verifies it (RS256 signature, issuer, audience,
expiry, at most five minutes old by default, nonce) and answers with a session.
A first-time subject gets a new account in the tenant you name.

```ts
createAuthExternalIdentityFeature({
  apple: {
    audiences: appleBundleIds,
    // The "Sign in with Apple" key of your developer account, see "Apple revocation".
    // A function is called at server start, not when this module loads.
    revocation: () => ({ teamId: appleTeamId(), keyId: appleKeyId(), privateKey: applePrivateKey() }),
  },
  google: { audiences: googleClientIds },
  newAccountTenantId: appTenantId,
  newAccountRoles: ["User"],
  guests: true,
});

// server auth config
sessionExchangeHandlers: {
  apple: AuthExternalIdentityHandlers.signIn,
  google: AuthExternalIdentityHandlers.signIn,
}
```

`POST /api/auth/session-exchange` with
`{ "method": "apple", "payload": { "provider": "apple", "identityToken": "...", "nonce": "...", "authorizationCode": "..." } }`.
**Nonce.** For every sign-in the app creates a random value, passes `sha256(value)` (hex)
to the native sign-in and the raw value here. The token then cannot be redeemed without
the raw value, so an intercepted token alone is worthless. This does not help when the
whole request with both is captured.

Apple requires the nonce. Google does not: a Google token issued without one is accepted
without one and can be redeemed repeatedly for up to six minutes (five minutes maximum
age plus one minute clock tolerance).

| Handler                  | Caller                                                     | Does                                                              |
| ------------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| `sign-in`                | anonymous                                                  | token to session, creates the account on first use                |
| `link`                   | signed in, fresh sign-in (see Options that lower security) | adds an identity to an account with a confirmed or trusted e-mail |
| `unlink`                 | signed in, fresh sign-in                                   | removes one; not the last one without another way in              |
| `external-identity:list` | signed in                                                  | own identities                                                    |
| `create-guest`           | anonymous, only with `guests: true`                        | takes `{ secret }`, new account, returns `{ email }`              |

`external-identity:list` also says per sign-in whether it was added without a fresh sign-in
(`linkedWithoutFreshSignIn`), so you can show the owner "added from an older session".

`clientLinkHandlers: false` closes `link` and `unlink` to clients (404) for an app that offers
neither. Your own server handlers can still dispatch `unlink`. `link` cannot be dispatched from
another handler; verify with `verifyProviderCredential` in `beforeTransaction`, then call
`linkIdentity`.

A provider without audiences is off. `unlink` signs the user out of every other session
and revokes their access tokens; the calling session stays.

For a guest the device generates a random secret (32 to 128 characters, from a
cryptographic random source), keeps it, and sends it to `create-guest`. The server
stores only its hash and returns the account's login address, never the secret. The
guest signs in with the normal password login (`auth-email-password`), using that
address and the secret as password.

**Fresh sign-in.** `link` and `unlink` accept a password, mail-code or passkey sign-in of the
last five minutes, or a session this feature issued from a verified provider token in that
window. The latter is a claim in the signed session token; it counts for these two handlers only,
and a tenant switch drops it.

Only a token bound to a nonce the app sent counts; a sign-in without the raw nonce, also under
`"when-sent"`, succeeds but is not fresh. To link or unlink, such an app signs in again with a nonce.

## Apple revocation

Apple expects apps that offer account deletion to revoke the Sign in with Apple sign-in. The
feature does that itself:

1. The app sends the `authorizationCode` of the native sign-in next to the identity token. The
   server exchanges it for a refresh token and stores it encrypted with the user's key.
2. Deleting the account (`user-data-rights` or `deleteIdentitiesOfUser`), `unlink` and an account
   claim queue the token. Your app calls nothing.
3. The job `revoke-apple-sign-ins` sends it to Apple every five minutes until Apple accepts. The
   deletion itself never waits for Apple. Your app has to run jobs for this.

An app that sends the code after the sign-in registers
`r.writeHandler(createKeepAppleCodeHandler(options, { name }))` in any feature of yours;
it takes `{ authorizationCode }` and keeps the token only for the caller's own Apple sign-in.

A token your own code still holds for a sign-in that is already gone goes to the same job with
`queueAppleRevocation(ctx, { refreshToken, clientId })`.

While Apple is on, a start without `revocation` fails. If Apple gives no token at sign-in, the user
is signed in, the failure is logged as an error, and the next sign-in tries again.

## Settings are checked at server start

`audiences` and `apple.revocation` take a value or a function. The feature calls the functions and
checks every setting in its start check (`r.startCheck`), so building the feature reads no secret
and `kumiko check` needs none. A server start with a missing or invalid setting fails and names it,
with or without a job runner. A test stack runs no start checks and fails the same way on first use.

## Options

```ts
createAuthExternalIdentityFeature({
  google: { audiences: () => googleClientIds() },
  newAccountTenantId: appTenantId,
  newAccountRoles: ["User"],
  newAccount: {
    // Without a schema, a request that carries `startData` is refused.
    startDataSchema: z.object({ coins: z.number().int().max(100) }),
    displayName: (_ctx, { claims }) => claims?.name,
    // Same transaction as the account: a returned failure or a throw creates nothing.
    onCreated: async (ctx, { userId, provider, startData }) =>
      createSaveGame(ctx, userId, startData),
  },
  // Answered as `appData` next to token and user.
  onSignedIn: async (ctx, { userId, isNewAccount }) => ({
    deviceCredential: await issueDeviceCredential(ctx, userId),
    isNewAccount,
  }),
  knownAccountsOnly: false, // true: unknown subjects get `unknown_identity`
});
```

`onSignedIn` runs after every sign-in with a provider token (not for `create-guest`), in the same
transaction: a throw leaves no session.

## Options that lower security

Every one is off or strict by default. This is the complete list.

| Option                                            | What it lowers                                                                                                                                                                                                                                                                                                                                                                              | When you need it                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `freshSignInToLink: { off: "why" }`               | `link` accepts any signed-in session, so a stolen or left-open one can attach its own Apple or Google account and sign in with it. Such a link is marked for good, and signing in with it removes only itself and marked ones linked after it (the older one wins). Removing anything else takes a password, mail-code or passkey sign-in, or one with an unmarked Apple or Google account. | Shipped apps link from days-old sessions, e-mail-link sessions or Google sign-ins without a nonce. |
| `google.nonce` / `apple.nonce: "when-sent"`       | A token that carries a nonce is accepted without the raw value, so an intercepted token works again while it is valid.                                                                                                                                                                                                                                                                      | The native library sets a nonce the app cannot read.                                               |
| `maxTokenAgeSeconds` above 300                    | A captured token stays usable longer.                                                                                                                                                                                                                                                                                                                                                       | The app hands over tokens its native library cached.                                               |
| `apple.revocation.authorizationCode: "when-sent"` | Sign-ins sent without the code cannot be revoked at Apple.                                                                                                                                                                                                                                                                                                                                  | App versions that do not send the code are still in use; remove it once they are gone.             |
| `apple.revocation: { off: "why" }`                | Deleting an account revokes nothing at Apple.                                                                                                                                                                                                                                                                                                                                               | The app is not distributed through the App Store.                                                  |
| `findExistingUser`                                | Your lookup (`{ userId, linkedWithoutFreshSignIn? }`) decides which account an unknown subject signs in to; matching by an unverified e-mail hands the account to whoever typed it. Delete the old row in the same transaction, or an unlinked sign-in comes back.                                                                                                                          | Accounts predate the feature.                                                                      |
| `isTrustedUnverifiedEmail`                        | Accounts with these unconfirmed addresses may link, so only return true for addresses no person can register.                                                                                                                                                                                                                                                                               | Your own synthetic guest addresses.                                                                |
| `hasOtherSignInMethod`                            | Replaces the password check before the last identity is unlinked; a wrong `true` locks the user out.                                                                                                                                                                                                                                                                                        | Accounts carry a password nobody knows.                                                            |

`freshSignInToLink` changes nothing about the token of the newly linked provider or about access
tokens, which never link. `unlink` answers `original_sign_in_required` when a marked sign-in tries to
remove an unmarked one, or a marked one that was linked before it or at the same time. An adopted
sign-in counts as linked when it was adopted. It takes a real reason: a start with an empty one or a placeholder
such as `todo` fails.

## Own handlers

A game with its own input format (for example older app versions) writes its own handler and
calls the same core. Neither the handler nor its feature needs `r.systemScope()`: the helpers bring
this feature's rights along (hooks such as `findExistingUser` then get this feature's context, as on
its own routes). The options come from `resolveExternalIdentityOptions`; the feature itself has to
be mounted.

```ts
// May ask Apple, so it runs before the transaction opens.
beforeTransaction: async ({ payload }, ctx) => ({
  isSuccess: true,
  data: await verifyProviderCredential(options, payload, ctx.obs.log),
}),
handler: async (event, ctx) => {
  if (!event.prepared) return invalidToken; // your own failure
  return signInWithIdentity(ctx, options, { identity: event.prepared, startData });
},
// signed in: linkIdentity(ctx, options, { user: event.user, identity })
//            add `password` (the account's own) for a session without a fresh sign-in
// guest:     createGuestAccount(ctx, options, { secret, startData })
```

`linkIdentity` with `password` checks it with the password login's own gates and its default
lockout limits, and a right one counts like a fresh sign-in (never for an access token).

List a sign-in handler under `sessionExchangeHandlers` with `dispatchOnly: true`, an anonymous
`access` and its own `rateLimit`.

The exchange route answers with token, user and, if `onSignedIn` returns something, `appData`.

## Server helpers

None of these is a route. Pass `event.user.tenantId`; they answer only for members of that tenant.
All work from any handler except `deleteIdentitiesOfUser`, which needs a `systemScope` one. Never
answer a client with another account's data on the strength of a subject it merely named: verify the
provider token first.

| Function                                                         | Use                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| `adoptIdentity(ctx, { userId, provider, subject })`              | migrate an own mapping; idempotent, `identity_taken` for a conflict |
| `userOfIdentity(ctx, { tenantId, provider, subject })`           | which member signs in with a verified subject                       |
| `identitiesOfUsers(ctx, { tenantId, userIds })`                  | data export, cleanup of old guests                                  |
| `isIdentityOfUser(ctx, { tenantId, userId, provider, subject })` | Apple's revocation notice                                           |
| `deleteIdentitiesOfUser(ctx, { tenantId, userId })`              | own account deletion, before removing the membership                |
| `queueAppleRevocation(ctx, { refreshToken, clientId })`          | a token from your own old revocation queue                          |

`adoptIdentity` checks no token: never pass it values a device sent. Pass
`linkedWithoutFreshSignIn: true` for a mapping of unknown origin. A handler that calls
`deleteIdentitiesOfUser` declares `agent: { risk: "high" }`, because the removal is irreversible.

## Deliberately not included

- **No merging by e-mail.** The token's e-mail is not stored and never used to match accounts; only your `findExistingUser` and `newAccount` hooks see it. Accounts get
  a synthetic `.invalid` address.
- **No web redirect flow**, no other providers, no profile data.
- **Not next to `auth-mfa`.** Boot refuses session-exchange handlers when MFA is mounted.

If you offer third-party sign-in on iOS, Apple requires offering Sign in with Apple too
(App Store Review Guideline 4.8).
