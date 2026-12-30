# use-all-bundled

One app with almost every bundled feature switched on, to look up how a feature is mounted.

Canonical smoke-sample. Mounts every bundled-feature so framework-CI catches feature-coverage gaps that real apps (which mount only what they use) silently miss.

## Start

You see an admin area with every bundled feature switched on.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/use-all-bundled
bun run dev
```

Open [http://localhost:4186](http://localhost:4186). Sign in as `admin@kumiko.dev` with password `kumiko-admin`.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Open Overview.
- Open Team or Audit.
- Use the search field above the menu to jump to a screen.

## Why

Real apps mount only the features they use. A wiring bug in any other bundled
feature would stay hidden until someone mounts it. This sample mounts them
together, so CI finds such a bug first.

## CI-Gate

The `use-all-bundled-smoke` job guards `release`. It boots the sample with `KUMIKO_DRY_RUN_ENV=boot` (no DB) so feature-wiring bugs surface before publish.

| Job                     | What it catches                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `use-all-bundled-smoke` | feature-wiring bugs: `Object.entries(undefined)`, self-extension, missing-requires, schema-Validators, `composeFeatures` failures. **No DB**. Boot exits after `createRegistry`. |

DB-backed boot (schema apply for every bundled feature against real Postgres + Redis, dispatcher round-trip) is gated by `src/__tests__/full-stack-boot.integration.test.ts` in the non-blocking `integration` CI-job. The prod-only paths (`assertSchemaCurrent`, `GET /health`) run in `packages/dev-server`'s `run-prod-app.integration.test.ts` — not against this sample's feature set.

## Boot-test (no DB, pre-flight)

```sh
KUMIKO_DRY_RUN_ENV=boot \
  DATABASE_URL=postgres://dummy:dummy@127.0.0.1:1/dummy \
  REDIS_URL=redis://127.0.0.1:1 \
  JWT_SECRET=$(openssl rand -base64 32) \
  KUMIKO_SECRETS_MASTER_KEY_V1=$(openssl rand -base64 32) \
  bun samples/apps/use-all-bundled/bin/main.ts
```

Exits 0 on success; any feature-wiring fault throws and exits 1.

## Coverage status

Every bundled-feature export is mounted except the held-back ones in `EXPECTED_HELD_BACK` (`scripts/check-coverage.ts`): utilities without `defineFeature` and scaffold-only features. They cannot be added to `APP_FEATURES` by design.

## Maintenance

When you add a new feature-export to `@cosmicdrift/kumiko-bundled-features` you MUST either:

1. Mount it in `src/run-config.ts`. `kumiko/schema.ts` picks up entities via
   `composeFeatures(APP_FEATURES)`; run `kumiko-schema generate` if the schema changed.
2. Or, if the feature is not yet smoke-ready, add it to `EXPECTED_HELD_BACK` in `scripts/check-coverage.ts` with a one-line reason.

CI fails otherwise via `Coverage lint`.
