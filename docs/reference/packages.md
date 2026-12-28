---
status: reference
verified: 2026-12-27
evidence: "packages/*/package.json (28 directories, none private); .changeset/config.json fixed group"
---

# Package set

The framework repo holds 28 package directories, all released in one lockstep version
group (`.changeset/config.json`). The five former re-export shims are gone; this page lists
where their code lives now.

## Real packages (28)

| Package | Purpose |
| --- | --- |
| `@cosmicdrift/kumiko-framework` | Engine, pipeline, API, DB, event store; subpath `/http` is the SSRF-safe egress client |
| `@cosmicdrift/kumiko-types` | Engine and DB type contracts without the runtime |
| `@cosmicdrift/kumiko-bundled-features` | Ready-made features (tenant, user, auth, files, billing, jobs and more), including the mail HTML renderer (`/renderer-mail-html`) and the PDF and image print client (`/renderer-puppeteer-client`) |
| `@cosmicdrift/kumiko-feature-ast` | Feature-file AST (parse, patch, render), the pattern library and the codemods a guard points to; subpath `/codemod` is the Bun-only codemod pipeline |
| `@cosmicdrift/kumiko-cli` | The `kumiko` CLI commands and `kumiko-upgrade` |
| `@cosmicdrift/kumiko-dev-server` | Dev server, `kumiko-dev`, `kumiko-schema`, `kumiko-build` |
| `create-kumiko-app` | `bun create kumiko-app` scaffolding and the feature manifest |
| `@cosmicdrift/kumiko-server-runtime` | Production boot: connections, schema-drift gate, lifecycle |
| `@cosmicdrift/kumiko-testing` | Test stack, seeding, preloads, integration runner |
| `@cosmicdrift/kumiko-guards` | AST guards and repo checks; subpath `/repo-manifest` is the `kumiko.json` schema and loader |
| `@cosmicdrift/kumiko-renderer` | Platform-agnostic renderer; subpaths `/headless/*` (UI logic, dispatcher contract), `/live` (HTTP dispatcher) and `/web/*` (web bindings) |
| `@cosmicdrift/kumiko-document-designer` | Template editor; stays its own package because apps mount it |
| `@cosmicdrift/kumiko-locale-de` | Opt-in UI and mail copy (German) |
| `@cosmicdrift/kumiko-locale-es` | Opt-in UI and mail copy (Spanish) |
| `@cosmicdrift/kumiko-locale-fr` | Opt-in UI and mail copy (French) |
| `@cosmicdrift/kumiko-locale-it` | Opt-in UI and mail copy (Italian) |
| `@cosmicdrift/kumiko-samples` | Packaged source of recipes and sample apps |
| `@cosmicdrift/kumiko-ai-foundation` | LLM, transcription and speech provider abstraction, AI connections and metering |
| `@cosmicdrift/kumiko-ai-agent` | Tool-loop agent: streamed turns, clarifying questions, approve/reject proposals, web chat |
| `@cosmicdrift/kumiko-ai-tasks` | Single-call AI tasks: `/extract` document data, `/triage` inbound messages |
| `@cosmicdrift/kumiko-ai-pipeline` | Tenant-editable per-step policy for AI pipelines defined in code |
| `@cosmicdrift/kumiko-ai-provider-anthropic` | Anthropic provider plugin for ai-foundation |
| `@cosmicdrift/kumiko-ai-provider-openai-compat` | Provider plugin for OpenAI-compatible chat completion APIs |
| `@cosmicdrift/kumiko-prompt-store` | Versioned prompt templates with rollback and an active-version resolver |
| `@cosmicdrift/kumiko-oauth-server` | OAuth 2.1 authorization server for MCP clients |
| `@cosmicdrift/kumiko-gaming` | Game building blocks: one-time grants, player name filter, streaks, sanctions, news with gifts, friends, blocks and reports |
| `@cosmicdrift/kumiko-gaming-payment` | Store purchases for games: Apple and Google receipt verification, refund notifications, client-side purchase flow |
| `@cosmicdrift/kumiko-gaming-ads` | Rewarded video ads whose reward is granted only after AdMob server-side verification |

## Removed packages (5)

These names are no longer published. The code lives in the target package.

| Removed package | Moved to |
| --- | --- |
| `@cosmicdrift/kumiko-headless` | `@cosmicdrift/kumiko-renderer/headless/*` |
| `@cosmicdrift/kumiko-dispatcher-live` | `@cosmicdrift/kumiko-renderer/live` |
| `@cosmicdrift/kumiko-renderer-web` | `@cosmicdrift/kumiko-renderer/web/*` |
| `@cosmicdrift/kumiko-http` | `@cosmicdrift/kumiko-framework/http` |
| `@cosmicdrift/kumiko-repo-manifest` | `@cosmicdrift/kumiko-guards/repo-manifest` |

Replace the imports and the `package.json` dependency per the table.

## Apps and samples

`apps/puppeteer-service` is the PDF and image rendering service. `samples/recipes/*` hold one
tested example per concept, `samples/apps/*` full sample apps; neither is published as its own
package.
