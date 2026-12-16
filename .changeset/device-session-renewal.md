---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
---

A native app can stay signed in for the whole session without the password. Right after signing in it asks once for a device secret and from then on trades that secret for a new token of the same session, until the session ends after 30 days or is signed out, revoked or invalidated by a password change.

<!-- kumiko-changes
feature: sessions
type: breaking
title: Native apps renew their token with a device secret
detail: `POST /api/auth/session/device` (bearer token only, a sign-in from the last five minutes, a live session) answers `{ isSuccess: true, deviceSecret, expiresAt }` once per session; a second call gets 409 `device_secret_exists`, a cookie session 403 `bearer_transport_required`, an older sign-in 422 `fresh_sign_in_required`. `POST /api/auth/session/renew` takes `{ sessionId, deviceSecret }` without a token and answers `{ isSuccess: true, token, deviceSecret, user: { id, tenantId, roles } }` with a token for the same session, roles read fresh from the database and the original sign-in time, so a renewal never counts as a fresh sign-in. Every renewal rotates the secret; the previous one stays valid until the new one has been used, so a lost response does not lock the app out. A secret that was already replaced and comes back ends the session, because two holders then use it. A renewal also runs the gate for the second factor: if the current role or policy demands one that the person has not set up, the renewal is refused and the next sign-in leads through the setup; an enrolled person is not asked again, and a passkey sign-in counts as both factors. Any rejection is 401 `device_session_invalid`. The session's 30-day end is never extended, no cookie is set, and only a SHA-256 of the secret is stored. The renew route shares the login rate limit per client IP unless `auth.sessionRenewRateLimit` is set. Apps with the sessions feature get both routes without configuration; `SessionStore`, `AuthRoutesConfig` and `SessionCallbacks` gained `deviceSecretIssuer` and `sessionRenewer`.
affects: SessionCallbacks, MfaStatusChecker, mfaStatusChecker, createSessionCallbacks
migration: Apps that mount sessions run `kumiko-schema generate` and ship the migration that adds the nullable columns `device_secret_family_hash`, `device_secret_hash`, `device_secret_previous_hash`, `signed_in_at` and `sign_in_method` to `store_user_sessions`. Code that builds a `SessionCallbacks` object by hand adds the two new callbacks. `mfaStatusChecker` and `MfaStatusChecker` take all six arguments now, `signInMethod` as `SignInMethod | undefined` and `purpose` as `"sign-in"` or `"session-renewal"`; an own wrapper passes both through, otherwise it no longer typechecks. If `purpose` got lost, an enrolled person cannot renew, and with the e-mail factor every renewal sends a code.
-->
