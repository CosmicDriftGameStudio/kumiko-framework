# Sign in with Apple and Google in a native app

A native app signs players in with Apple or Google, or lets them start as a guest and attach Apple or Google later.

## What you learn here

1. `signInFeatures` in `src/feature.ts` mounts the features with your Apple bundle id and Google client id as audiences.
2. `signInAuthConfig` lists `sign-in` under `sessionExchangeHandlers`. The app posts the provider's identity token to `POST /api/auth/session-exchange` and gets a session; an unknown subject gets a new account.
3. For a guest the app sends a secret to `create-guest`, gets an address back and uses both with `POST /api/auth/login`.
4. A signed-in guest calls `link` with an identity token. It needs a sign-in within the last five minutes: password, mail code, passkey, or a fresh Apple or Google token.

## Apple revocation

Apple expects the sign-in to be revoked when an account is deleted. Give `signInFeatures` your Sign in with Apple key as `appleRevocation` (a function that reads the environment is called at server start, which fails if a value is missing) and send the `authorizationCode` of the native sign-in next to the identity token. Unlinking or deleting then revokes it without any call from your code; the test shows it for `unlink`.

## Options

`src/own-accounts.ts` shows the options for a game that brings its own data: a save game created together with the account, start data checked by a schema, players that existed before the feature, data answered with the sign-in, guest addresses that may link, linking without a fresh sign-in, and a second input format handled by an own handler on the same core. Each option is described in the [feature README](../../../packages/bundled-features/src/auth-external-identity/README.md).

## Keep in mind

- Accounts are never merged by e-mail address. They are matched by provider and subject only.
- The device generates the guest secret (32 to 128 random characters) and keeps it. The server stores only a hash, so a lost secret loses a guest account that has nothing linked.
- Where an app offers a third-party sign-in on iOS, Apple requires offering Sign in with Apple too (App Store Review Guideline 4.8).
- The feature does not run next to `auth-mfa`.

## Run the test

From the repo root; the test needs the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml samples/recipes/sign-in-apple-google
```

## License

MIT, see [LICENSE](../../../LICENSE).
