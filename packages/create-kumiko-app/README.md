# create-kumiko-app

Scaffold a new [Kumiko](https://kumiko.rocks) app in seconds.

```sh
bun create kumiko-app my-app
```

The interactive picker asks which bundled features you want
(auth, multi-tenant, files, notifications, billing, …). Hard dependencies
are resolved automatically — picking `auth-email-password` pulls in
`user` and `tenant` for you.

The **AI assistant** is preselected: a button in the app header that opens a chat
window. It comes with the Anthropic and OpenAI-compatible providers, the prompt
store and the secrets feature. No model is connected out of the box: sign in as
admin, add a connection under "AI providers" and pick a standard text model.

## Non-interactive

```sh
bun create kumiko-app my-app --yes      # take every recommended feature
bun create kumiko-app my-app --blank    # no demo tasks, no assistant, no seeded password; set it via "forgot password"
bun create kumiko-app --print-manifest  # JSON dump of the picker choices
```

## What lands on disk

`bun create kumiko-app my-app` generates a runnable workspace:

- `package.json` — `@cosmicdrift/kumiko-*` deps pinned to the current release
- `bin/main.ts` — production-bootstrap, calls `runProdApp({ features, … })`
- `src/run-config.ts` — your picked features as `APP_FEATURES`
- `tsconfig.json`, `.env.example`, `README.md`

First boot:

```sh
cd my-app
bun install
docker compose up -d --wait   # local Postgres + Redis
bun dev                       # URL in the banner
```

## How it stays in sync

The picker reads a vendored copy of `feature-manifest.json` from the
framework's `samples/apps/use-all-bundled` workspace. A CI drift-test
fails if the vendored copy goes stale — run `bun run gen:manifest`
inside `samples/apps/use-all-bundled` to refresh both copies.
