# Kumiko

> A backend framework for business software in TypeScript. You describe the domain and get the backend for it: schema, auth, roles, audit log, multi-tenancy and realtime updates, as TypeScript code in your own repo.

[![CI](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml) [![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/CosmicDriftGameStudio/kumiko-framework/badges/.github/badges/coverage.json)](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![npm](https://img.shields.io/npm/v/@cosmicdrift/kumiko-framework.svg)](https://www.npmjs.com/package/@cosmicdrift/kumiko-framework) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.4.4-black.svg)](https://bun.sh) [![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework) [![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework) [![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework) [![Discord](https://img.shields.io/badge/discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/n97fs3n3H8)

<details>
<summary>Other things people say about Kumiko</summary>

> **"With Kumiko, everything is faster!"** <sup>\*faster than building it all from scratch again without Kumiko. Sample size: n=1 (the author).</sup>
>
> **"90% of developers say: Kumiko makes everything faster."** <sup>\*we asked 10.</sup>
>
> **"Enterprise-ready since day one."** <sup>\*day one hasn't arrived yet.</sup>
>
> **"Battle-tested in production."** <sup>\*the production of demo samples.</sup>
>
> **"Multi-tenant out of the box."** <sup>\*box not included.</sup>
>
> **"Zero-config."** <sup>\*after the initial 47-step setup.</sup>
>
> **"Realtime with <1ms latency."** <sup>\*on localhost, Wi-Fi off, exactly one tenant named "test".</sup>
>
> **"Scales to millions of users."** <sup>\*theoretically, provided Postgres, Redis, Meilisearch, and your wallet all cooperate.</sup>
>
> **"Type-safe down to the last line."** <sup>\*`any` is also a type.</sup>
>
> **"Kumiko — because framework frameworks need a framework too."**

</details>

## What's new

### Native iOS and Android app from the same schema

You write no second app for the phone. An empty app shell fetches the schema from the server and renders every declared screen with the platform's own controls. The same shell already runs two apps, publicstatus and Veridom. Web on the left, iPhone on the right, both from one schema (German UI):

| Web | iPhone |
|:---:|:---:|
| <img src="docs/readme/native-publicstatus-web.jpg" width="640" alt="publicstatus: new incident form on the web"> | <img src="docs/readme/native-publicstatus-iphone.jpg" width="200" alt="The same form in the iPhone app"> |
| <img src="docs/readme/native-veridom-web.jpg" width="640" alt="Veridom: lease contract on the web"> | <img src="docs/readme/native-veridom-iphone.jpg" width="200" alt="The same detail page in the iPhone app"> |

Lists, forms, sheets, dialogs, record pages and dark mode run natively. A hand-built screen gets a native version or an "Open on the web" page. Published since 0.428.0 as `@cosmicdrift/kumiko-renderer/native`, `/native-ios` and `/native-android`. What runs natively per screen and field type is on [Native coverage](https://docs.kumiko.rocks/en/concepts/native-coverage/), the way to a run on a device in [Kumiko mobile version](https://docs.kumiko.rocks/en/guides/mobile-version/).

### AI assistant

The assistant proposes a plan, a person reviews each step, and nothing runs before approval. Each step shows a traffic light, the assistant keeps working in the background with one member's rights, rebuilds document templates from a PDF and lists every AI call with its cache share. Example: the Veridom inbox turns a tenant's mail into a case, a tradesperson order and a reply.

![Veridom inbox: an incoming mail, the AI's plan with one light per step](docs/readme/ai-assistant-veridom-inbox.jpg)

### AI packages under MIT

Eight packages bring AI features into an app. AI foundation and providers: `@cosmicdrift/kumiko-ai-foundation` with `-ai-provider-anthropic` and `-ai-provider-openai-compat` handles model connections and AI calls. Agent: `@cosmicdrift/kumiko-ai-agent` is an assistant that proposes actions and runs them after approval. Tasks and pipeline: `-ai-tasks` extracts and triages, `-ai-pipeline` chains steps with trial runs. Prompt store: `-prompt-store` keeps versioned prompts. OAuth server: `-oauth-server` signs in MCP clients. Start with [AI wiring](docs/guides/ai-wiring.md) and the recipes [ai-agent-basic](samples/recipes/ai-agent-basic), [ai-triage](samples/recipes/ai-triage) and [field-service-mobile](samples/recipes/field-service-mobile).

### Timeline Murder: an AI pipeline on Kumiko

[Timeline Murder](https://timelinemurder.de) is a detective game with an Expo app and Kumiko as the server. Its cases come out of an AI pipeline: every text step writes three variants, checks them against rules and lets three judges pick one. Cases and app exist in nine languages. The back office plans seasons and events on a schedule that flags gaps, built with the new `timeline` screen type.

| Pipeline | App |
|:---:|:---:|
| <img src="docs/readme/timeline-murder-pipeline.svg" width="520" alt="Pipeline from schedule to published case: three variants, rule check, three judges, puzzle generator, media, review"> | <img src="docs/readme/timeline-murder-app-case.jpg" width="260" alt="A 1924 case in the app"> |

![Back-office schedule (German UI): seasons, events and gaps by quarter](docs/readme/timeline-murder-schedule.jpg)

### Try what's next

Every merge to `main` ships as a pre-release on the `next` channel: Help Center, the `timeline` screen type, sign-in with a mail code, mail as a second factor and passkeys. Bump all Kumiko packages together:

```bash
bun add \
  @cosmicdrift/kumiko-framework@next \
  @cosmicdrift/kumiko-bundled-features@next \
  @cosmicdrift/kumiko-renderer@next
```

More on [kumiko.rocks/updates](https://kumiko.rocks/updates/).

## What it does

You write:

```typescript
const taskEntity = createEntity({
  name: "task",
  table: "read_tasks",
  fields: {
    title: createTextField({ personal: false, reason: "is_business_data", required: true }),
    status: createTextField({ personal: false, reason: "is_business_data", sortable: true }),
    isArchived: createBooleanField({ default: false }),
  },
  softDelete: true,
});

export const taskFeature = defineFeature("tasks", (r) => {
  r.crud(taskEntity, {
    write: { access: { roles: ["Admin", "User"] } },
    read: { access: { openToAll: { reason: "any signed-in user may list and view tasks" } } },
  });
});
```

Every text field states whether it holds personal data. A field without that stance fails at boot.

You get, for free:

- Tenant scoping: every entity is tenant-scoped by default.
- An audit trail: every write appends to the event log, and you can run time-travel queries against it.
- Auth and sessions with email/password, JWT and role-based access, down to single fields and rows.
- Personal data encrypted per person, with GDPR export and erasure built in.
- Bundled features for auth, mail, files, billing, jobs, delivery to email, push and chat channels, and more. `bun create kumiko-app` lets you pick the ones you need.
- Realtime updates over SSE, delivered by the async event-dispatcher.
- A schema-driven UI: lists, forms, record pages and dashboards declared with `r.screen`, custom screens where you need them.
- Boot validation: an inconsistent declaration stops the app with a message that names the fix.
- Strict types throughout, without `any` or magic strings.

## Quickstart

### New app (recommended)

```bash
bun create kumiko-app my-app
cd my-app
[ -f .env ] || cp .env.example .env   # only if the app came without a .env: then set JWT_SECRET + KUMIKO_SECRETS_MASTER_KEY_V1
bun install
bun dev
```

The interactive picker wires bundled features (auth, tenant, files, delivery channels, …) and resolves hard dependencies for you.

Add a domain feature later:

```bash
kumiko add feature product-catalog
```

### Framework repo (contributors)

You need [Bun](https://bun.sh/) ≥ 1.4.4 and [Docker](https://www.docker.com/) for PostgreSQL, Redis, Meilisearch and an S3-compatible file store (RustFS).

```bash
git clone git@github.com:cosmicdriftgamestudio/kumiko-framework.git
cd kumiko-framework
bun install
bun kumiko dev      # Postgres :15432, Redis :16379, Meilisearch :17700, S3 :19000
bun kumiko check    # Biome + TypeScript + tests + guards
```

```bash
bun kumiko          # interactive CLI
bun kumiko test     # unit tests
bun kumiko test integration
bun kumiko test e2e
bun kumiko test all
```

To try a recipe:

```bash
cd samples/recipes/basic-entity
bun test
```

## Why use this

Kumiko is built for B2B SaaS and internal tools, so multi-tenancy and the audit trail are part of the core.

It talks to Postgres directly through Bun.SQL and EntityTableMeta, without an ORM, and keeps one database as the single source of truth.

Features are declarations on the `r` registrar, so a coding agent can read and change them like any other code.

You can self-host on your own server, at a host of your choice or in your own Kubernetes cluster, which keeps your data in the EU if you need it there.

## For coding agents

The framework package ships its own guide for coding agents: `node_modules/@cosmicdrift/kumiko-framework/AGENTS.md`. Next to it, `agents/` holds files generated from the framework source: an index of the bundled features, the API signatures of every entry point, the UI widgets, every boot rule and one tested example per concept. A guard fails the build when they drift from the source, so they match the installed version and an agent doesn't work from an API that no longer exists. Point your app's own `AGENTS.md` or `CLAUDE.md` at them.

## Architecture

| Layer | Tech |
|-------|------|
| Runtime | Bun |
| API | Hono |
| DB | Postgres via Bun.SQL (EntityTableMeta + SQL migrations) |
| Auth | jose (JWT) |
| Search | Meilisearch |
| UI | React + Expo (Web + Mobile) |
| Realtime | SSE via Redis Pub/Sub |
| Async side-effects | Event-dispatcher (search index, SSE broadcast, projections) |
| Tests | bun:test |

Pipeline flow:

```
HTTP Request
  → JWT Auth (Hono middleware)
  → Dispatcher
    → Zod schema validation
    → Access check (entity-level roles)
    → Field-level write check
    → Validation hooks
    → Handler (event append + projection write, one TX)
    → Feature postSave hooks (same TX)
  → Response (with field-level read filtering)

After commit (async, eventually consistent):
  → Event-dispatcher drains kumiko_events
    → Meilisearch index update
    → SSE broadcast (Redis Pub/Sub)
    → r.multiStreamProjection consumers
```

The event log is the audit trail: every write appends to `kumiko_events`
inside the handler transaction. Search indexing and realtime updates run
after commit through the dispatcher, outside the request's transaction.

## Tutorial app: Show Pony

[Show Pony](https://show-pony.kumiko.rocks) is a multi-tenant RSVP app built entirely on Kumiko.
Tutorial: [docs.kumiko.rocks/en/show-pony](https://docs.kumiko.rocks/en/show-pony/) · Source: [show-pony](https://github.com/CosmicDriftGameStudio/show-pony)

| Public invite (no account) | Host dashboard (schema-driven) | Platform ops (multi-tenant) |
|:---:|:---:|:---:|
| ![Public RSVP page](docs/readme/show-pony-public-rsvp.png) | ![Host events list](docs/readme/show-pony-host-events.png) | ![Platform overview](docs/readme/show-pony-platform.png) |

These are the same screenshots [docs.kumiko.rocks](https://docs.kumiko.rocks/en/show-pony/) uses, taken by the Playwright matrix in show-pony.
After UI changes, run `cd show-pony && bun run screenshots`, copy the result to `kumiko-platform/apps/docs/public/screenshots/show-pony/`, then run `bun run sync:readme-screenshots` in this repo.

## Live apps

| App | What it shows | Links |
|-----|---------------|-------|
| **Show Pony** | Tutorial app: multi-tenant RSVP, anonymous public writes, schema-driven host UI, billing hooks | [Live](https://show-pony.kumiko.rocks) · [Tutorial](https://docs.kumiko.rocks/en/show-pony/) · [Source](https://github.com/CosmicDriftGameStudio/show-pony) |
| **PublicStatus** | Multi-tenant status pages with uptime monitoring, chat alerts, custom domains and white-label branding | [Live](https://publicstatus.eu) |
| **Offlot** | Campaign workflow for used-car dealers: VIN reading, channel-specific copy, scheduling, public vehicle pages and leads | [Live](https://offlot.app) |
| **CashColt** | Multi-tenant credit planner with property folders, building savings and rental cashflow | [Live](https://cashcolt.kumiko.rocks) |
| **Timeline Murder** | Detective game with an Expo app and Kumiko as the server: AI content pipeline in nine languages, server-checked accusations, push, backoffice with a release schedule | [Live](https://timelinemurder.de) · [Showcase](https://kumiko.rocks/showcases/timeline-murder/) |

## Samples

Every feature has a tested, runnable example. [packages/framework/agents/examples.md](packages/framework/agents/examples.md) lists every recipe; the examples live in two folders:

- [`samples/recipes/`](samples/recipes/) holds one feature definition and one test per concept.
- [`samples/apps/`](samples/apps/) holds full-stack demos with a dev server and a browser client.

## Documentation

Full docs: [docs.kumiko.rocks](https://docs.kumiko.rocks).

## Status

Kumiko is pre-1.0 and under active development. APIs may change between minor versions until 1.0 ([stability policy](docs/reference/stability-policy.md)).

A minor version already means a breaking change. The beta starts in January 2027: from then on, `latest` moves with a release train every two weeks and `next` carries a canary build of every merge to `main`. 1.0 is targeted for June 2027 ([plan](docs/plans/release-channels-beta-1.0.md)). Every breaking change ships with a migration note in its package changelog, indexed in [CHANGELOG.md](./CHANGELOG.md). In an app, `bunx kumiko-upgrade` lists what changed since your installed version and `--apply` runs the codemods.

Used in production at [publicstatus.eu](https://publicstatus.eu), [offlot.app](https://offlot.app), [cashcolt.kumiko.rocks](https://cashcolt.kumiko.rocks) and [timelinemurder.de](https://timelinemurder.de).

Since 0.428.0: native iOS and Android apps from the same schema as the web UI (see [What's new](#whats-new)).

## Join in

Kumiko is pre-1.0 and changes quickly. Help is welcome even if you're not a framework hacker.

Good ways to start:

- Walk through the [Show Pony tutorial](https://docs.kumiko.rocks/en/show-pony/) and open an issue if something confuses you. That counts as a docs fix.
- Pick a [recipe](samples/recipes/) close to your use case. A failing or missing recipe is a real bug.
- Docs, translations and screenshot drift in samples are always fair game.

Before a bigger PR, skim [CONTRIBUTING.md](./CONTRIBUTING.md) and open an issue for new features, so you don't build something we're already shipping.

Questions go to [GitHub Issues](https://github.com/CosmicDriftGameStudio/kumiko-framework/issues) or hello@kumiko.rocks. Help is best effort, without a set response time.

Every merged PR needs tests where they make sense; every new framework feature needs a recipe. By contributing, you agree your contributions are licensed under the same MIT terms (see [LICENSE](./LICENSE)).

## License

Kumiko is released under the [MIT License](./LICENSE). Build, run and sell anything with it, including hosted services. Releases published before this change carry BUSL-1.1 and stay under that license.

## Kumiko Studio

Want the app built for you? [Kumiko Studio](https://studio.kumiko.rocks) builds it on Kumiko.

© 2026 Marc Frost, Cosmic Drift Game Studio.
