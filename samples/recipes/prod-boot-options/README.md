# Prod boot options

Declare mail, KMS, file storage, demo mode, seeds and signal handling as
`runProdApp` options instead of wiring them by hand in `bin/main.ts`. Each
option mounts the matching bundled feature, reads its env block and fails
the boot with a clear message when the env is incomplete.

## What it shows

- **`mail`**: `{ transport: "smtp-env" }` mounts `channel-email` with an
  SMTP transport from `SMTP_*` and makes the auth mail flows use it.
  `"inmemory"` is for dev and tests and is rejected in production.
- **`kmsMode`**: `"required"` builds the KMS adapter and blind-index key from
  `PLATFORM_KEK`, `SUBJECT_KEYS_DATABASE_URL` and `KUMIKO_BLIND_INDEX_KEY` and
  aborts without them. `"optional"` uses them when present.
  `{ plaintextReason }` stores PII in plaintext on purpose.
- **`fileStorage`**: `{ provider: "auto" }` mounts the S3 provider when
  `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY` and `S3_SECRET_KEY` are complete. In
  production a partial S3 env aborts the boot; in dev it falls back to
  in-memory storage.
- **`demoMode`**: `GET /demo-mode` publishes the notice, and `readOnly: true`
  answers every write except query and login with `403 demo_read_only`.
- **`signals`**: SIGTERM and SIGINT run `stop()` with a drain timeout, then
  exit 0, or exit 1 on timeout or error. `signals: false` leaves the process
  signals to the host.
- **`seeds`**: `{ demoTenant, demoAdminFromEnv, sysadminFromEnv, run }`
  replaces hand-written tenant and admin seeds; needs the auth features (not
  mounted here). `bootstrapAdminFromEnv: { ensureRoles: true }` adds roles
  that `roles` gained since the first boot to the owner's existing membership
  on every boot (additive, never removes). `seeds` (and `run`) also take
  keyed entries `{ key, run }`: `run` answers `"done"` to write a
  `boot-seed:<key>` marker (in `kumiko_es_operations`, no app migration) and
  never runs again, `"retry"` or a throw runs it on the next boot. Keys are
  unique per app, renaming a key runs the seed again; replicas boot one at a
  time per seed. `releaseProbeFromEnv: { tenant: { id, key, name }, roles }`
  seeds one verified account without global roles from
  `KUMIKO_RELEASE_PROBE_EMAIL` and `KUMIKO_RELEASE_PROBE_PASSWORD` (at least 32
  characters) for a post-deploy check; nothing happens while both are unset, and
  a failing probe seed is logged without stopping the app. A
  changed password replaces the stored one and ends the old sessions, unless the
  account has global roles, a membership in another tenant or other roles than
  configured. Roles are only set when the account is created, so new `roles` need
  a new probe email; never use the address of a person.
- **`previewLogin`**: `{ loginKey }` mounts `GET /__kumiko/preview-login?exp=&sig=`,
  which signs the bootstrap owner in (302 to `/`, the normal auth cookies) when
  `sig` is the hex HMAC-SHA256 of `kumiko-preview-login:<exp>` under `loginKey`
  and `exp` lies at most about 90 seconds ahead. Any other link answers 403.
  Without the option or with an empty key the route does not exist.
- **`billing`**: `{ stripe: { priceToTier }, defaultTier }` mounts the Stripe
  bridge and the tier-sync webhook route; needs `billing-foundation` and
  `tier-engine`.

## Flow

1. `src/app.ts` lists the features and the boot options.
2. `bin/server.ts` passes both to `runProdApp`.
3. The test boots with `KUMIKO_DRY_RUN_ENV=boot`, which runs the full
   validation and exits before any DB or Redis connection: a complete
   production env passes, a partial S3 or missing KMS env aborts the boot,
   and a missing `SMTP_HOST` shows up in the env inventory under
   `runProdApp.mail`, because the options add their env blocks to the app's
   `envSchema`.

## Run

```bash
bun test samples/recipes/prod-boot-options
```
