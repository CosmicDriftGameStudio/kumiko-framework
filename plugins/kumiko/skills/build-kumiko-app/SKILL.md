---
name: build-kumiko-app
description: Create a new Kumiko app or add features to an existing one. Use when the user wants to build a business app, SaaS, admin tool, internal tool, CRUD app or multi-tenant backend with Kumiko or the @cosmicdrift/kumiko-framework package, or when a project contains kumiko.config.ts.
---

Kumiko apps are declared, not wired. Entities, handlers, screens and navigation are registered in features; the framework builds the endpoints, tables, events and UI from them. Do not invent the API from memory. The installed version documents itself.

## 1. Get a project

- New app: `bun create kumiko-app <name> --yes` (without `--yes` an interactive picker opens). Use bun, not npm or npx. `--blank` scaffolds no demo data, so `src/features/tasks/feature.ts` does not exist; use the worked examples in `agents/examples.md` instead.
- Then `cd <name>`, `bun install`. From 0.431.0 the app comes with a `.env` that holds fresh secrets: never overwrite it. Only if there is no `.env`, `cp .env.example .env` and set `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_V1`. With the demo starter, the generated `.env` leaves `DEMO_ADMIN_PASSWORD` commented out: always uncomment and set it, or `bun run boot` checks nothing. Generate values with the commands `.env.example` names (`openssl rand -base64 32` for the two secrets, `openssl rand -hex 24` for the password) and never print them. Run `docker compose up -d --wait` before `bun dev`.
- `bun run boot` exits 0 with a message when variables are missing; that is no proof the app works. Check the output, not only the exit code.
- Existing app: confirm `kumiko.config.ts` exists in the project root.
- Docs for the user: https://docs.kumiko.rocks

## 2. Read the framework guide first

Read these before writing any feature code. They ship inside the package and always match the installed version:

1. `node_modules/@cosmicdrift/kumiko-framework/AGENTS.md` (mental model, rules, commands, "I need X, use Y")
2. `node_modules/@cosmicdrift/kumiko-framework/agents/features-index.md` (every bundled feature, one line each)

Open `agents/features.md`, `agents/api.md`, `agents/examples.md` and `agents/boot-rules.md` (same folder) only for the part you need. Do not read `dist/*.d.ts`.

## 3. Order of work for a feature

1. Search `features-index.md` for a bundled feature that already does the job (auth, notifications and reminders, jobs, files, billing, audit, search, and so on). Mount and configure it instead of building your own.
2. Find the closest worked example in `agents/examples.md` and read it fully.
3. Look up each function and option in `agents/api.md`.
4. Build with the declarative blocks: `defineFeature`, `r.crud`, `r.writeHandler`, `r.queryHandler`, `r.screen`, `r.nav`, `r.translations`. Start from the scaffolded `src/features/tasks/feature.ts`.
5. Mount the feature in `src/run-config.ts` (`APP_FEATURES`).
6. Write an integration test next to it (see rules below).
7. Run the commands below and fix what they report.

## Rules that matter most

- Data goes through handlers. Never write SQL `INSERT`, `UPDATE` or `DELETE` on an entity table. Entities are event sourced; the table is a projection.
- UI goes through declarative screens (`r.screen`) and the renderer widgets. Do not hand-write JSX pages when a screen type covers it.
- Every handler has a Zod schema and an access rule. `r.crud` needs `write.access` and `read.access`.
- Tests are integration tests over real HTTP: `setupAppTestStack([feature])` and `seedTenant(stack)` from `@cosmicdrift/kumiko-dev-server/testing`, then `tenant.api.writeOk` and `tenant.api.queryOk`. Each test seeds its own tenant. Never build a dispatcher by hand.
- Boot errors name the rule and the fix. Apply that fix; do not work around the check. Rule ids are explained in `agents/boot-rules.md`.
- No `any`. Validate external data once at the boundary.

`AGENTS.md` has the full list. Where it differs from this skill, `AGENTS.md` wins.

## Commands (run in the app root)

| Goal | Command |
| --- | --- |
| Run with demo data | `bun dev` |
| Boot validation | `bun run boot` |
| Boot, guards, managed files | `bun run check` |
| Types / lint | `bun run typecheck`, `bun run lint` |
| Unit tests | `bun run test` |
| Integration tests (needs `docker compose up -d`) | `bun run test:integration` |
| Migration after an entity change or a newly mounted bundled feature | `bun run schema:generate <name>` |
| Apply migrations | `bun run schema:apply` |

Integration tests need Postgres and Redis from the app's `docker compose`. If Docker is not running, say so instead of skipping the tests.

## Finish

Report which bundled features you mounted, which files you added, and the results of `bun run check` and the integration tests.
