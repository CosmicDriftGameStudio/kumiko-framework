---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

New feature `auth-external-identity`: sign-in with Apple and Google for native apps, plus optional guest accounts.

<!-- kumiko-changes
feature: auth-external-identity
type: improvement
title: Sign in with Apple and Google, and guest accounts
detail: Mount createAuthExternalIdentityFeature with the client ids of your apps and add its sign-in handler to sessionExchangeHandlers. The app passes the SHA-256 (hex) of a random nonce to the native sign-in and the raw value with the token; a token that carries a nonce is refused without it. Apple requires the nonce, Google accepts a token issued without one. link needs a sign-in from the last five minutes (fresh_sign_in_required otherwise) and a confirmed e-mail address (email_not_verified otherwise), and a sign-in that runs while the identity is unlinked or the account's credentials change is refused, as is a link whose proof began before such a change. The logger redacts identityToken and nonce. The new table needs a migration. Apps running auth-mfa cannot mount sign-in as a session exchange.
-->

<!-- kumiko-changes
feature: auth-external-identity
type: improvement
title: Guest secrets come from the device, unlinking signs out other sessions
detail: create-guest takes a secret of 32 to 128 characters that the app generates and keeps, and answers with the guest's email only. unlink needs a sign-in from the last five minutes (fresh_sign_in_required otherwise) and revokes the user's other sessions.
-->

<!-- kumiko-changes
feature: auth-external-identity
type: improvement
title: A session from a nonce-bound provider token may link and unlink
detail: For five minutes it counts as a fresh sign-in for the link and unlink handlers of this feature, not for any other fresh-sign-in gate. A sign-in without the raw nonce does not count.
-->

<!-- kumiko-changes
feature: auth-external-identity
type: improvement
title: Options for apps that bring their own accounts and sign-in format
detail: New options newAccount (display name, start data, onCreated in the same transaction), knownAccountsOnly, findExistingUser, isTrustedUnverifiedEmail, hasOtherSignInMethod, onSignedIn (its value is answered as appData by the session exchange route), clientLinkHandlers: false closes link and unlink to clients, and per provider nonce ('when-sent' accepts a token without one) and maxTokenAgeSeconds. freshSignInToLink: { off: 'why' } lets any signed-in session link; such a sign-in is marked (linkedWithoutFreshSignIn). Signing in with a marked one removes only itself and marked ones linked after it; everything else answers original_sign_in_required. The sign-in, link and guest logic is callable from own handlers (verifyProviderCredential, signInWithIdentity, linkIdentity, createGuestAccount, verifyIdentityToken, with the options of resolveExternalIdentityOptions); signInWithIdentity, linkIdentity, createGuestAccount, adoptIdentity, queueAppleRevocation and createKeepAppleCodeHandler work from handlers and features without r.systemScope(). findExistingUser returns { userId, linkedWithoutFreshSignIn? }. linkIdentity takes the account's password in place of a fresh sign-in. adoptIdentity (with linkedWithoutFreshSignIn for a mapping made that way), userOfIdentity, identitiesOfUsers, isIdentityOfUser, and deleteIdentitiesOfUser serve server code. apple.audiences, apple.revocation and google.audiences may be functions; every setting is checked when a server process starts, so kumiko check needs no secrets. Defaults behave as before.
-->

<!-- kumiko-changes
feature: auth-external-identity
type: improvement
title: Sign in with Apple is revoked when the account goes
detail: While Apple is on, the app sends the authorizationCode of the native sign-in and the server needs apple.revocation (teamId, keyId, privateKey), otherwise the server does not start. Deleting the account, unlinking and an account claim queue the revocation and the job revoke-apple-sign-ins sends it to Apple until it is accepted. createKeepAppleCodeHandler keeps the token for an app that sends the code after the sign-in, queueAppleRevocation queues a token your own code still holds. apple.revocation: { off } needs a real reason. authorizationCode: "when-sent" lets older app versions keep signing in. The new table and columns need a migration.
-->
