# Kumiko

Kumiko is a TypeScript framework for business apps with a built-in AI assistant that works on your app's own data, released under the [MIT license](./LICENSE).

[![CI](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![npm](https://img.shields.io/npm/v/@cosmicdrift/kumiko-framework.svg)](https://www.npmjs.com/package/@cosmicdrift/kumiko-framework) [![Discord](https://img.shields.io/badge/discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/n97fs3n3H8)

![The assistant in a Kumiko app: a proposed change waits for approval](docs/readme/ai-assistant-proposal.jpg)

*You ask for a change. The assistant answers with a card, "What will happen", that lists the steps. Nothing is written until you press "Apply".*

No API key? [See it without a key](#see-it-without-a-key).

<!-- features-at-a-glance:begin (generated, do not edit) -->

## What's in the box

Every app has screens from your schema for web, iOS and Android, tenant isolation, roles down to the field and a history of every change. On top you switch on any of these 57 features, all MIT. Every app runs on Bun, Postgres and Redis; "Extras" names only what a feature needs on top, an empty cell means nothing else.

UI: ● ready-made screens · ◐ pieces for your own screens · ○ no screens, you call it from code · \* opens on the web in the native app.

<table>
<tr><th>Feature</th><th>In short</th><th>UI</th><th width="140">Extras</th></tr>
<tr><td colspan="4"><h3>🔑 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#sign-in-and-accounts">Sign-in and accounts</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/auth-login-methods/">Sign-in</a></td><td>password, passkeys, mail code, two-step</td><td>●</td><td>Mail server for mail code and reset</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-sign-in-apple-google/">Sign in with Apple and Google</a></td><td>native app sign-in and guest accounts</td><td>○</td><td>Apple and Google developer accounts</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/user-profile/">Users and profile page</a></td><td>one identity across tenants, own account page</td><td>●</td><td>Mail server, if it should send mail</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/sessions/">Sessions</a></td><td>signed-in devices, sign one out</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/personal-access-tokens/">Access tokens</a></td><td>revocable tokens for scripts and integrations</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/ai/reference/oauth/">OAuth server</a></td><td>outside agents sign in with the user's consent</td><td>● *</td><td></td></tr>
<tr><td colspan="4"><h3>🏢 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#tenants-and-settings">Tenants and settings</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/tenant/">Tenants</a></td><td>tenants, members and invitations</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/config/">Settings and secrets</a></td><td>settings per tenant and user, encrypted API keys</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/host-routing/">Tenant from the subdomain</a></td><td>the subdomain opens the matching tenant</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/tenant-handover/">Try before signup</a></td><td>work without an account, keep data on signup</td><td>○</td><td></td></tr>
<tr><td colspan="4"><h3>✉️ <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#notifications-mail-and-letters">Notifications, mail and letters</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/notifications/">Notifications</a></td><td>one call to email, push, in-app and chat</td><td>●</td><td>Per channel: mail server, push keys, or a chat webhook</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/inbound-mail/">Inbound mail</a></td><td>reads a mailbox, turns mails into records</td><td>●</td><td>IMAP mailbox</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/letters/">Postal letters</a></td><td>sends a PDF as a printed letter, with status</td><td>○</td><td>LetterXpress, S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/lifecycle-mails/">Lifecycle mails</a></td><td>mail series for new tenants on day 1, 3 and 14</td><td>○</td><td>Mail server</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/broadcasts/">Operator broadcasts</a></td><td>message all customers, second admin approves</td><td>●</td><td>Mail server</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/design-mail-and-pdf-templates/">Mail and PDF templates</a></td><td>edit mail and PDF texts in the app, per tenant</td><td>●</td><td>PDF service</td></tr>
<tr><td colspan="4"><h3>📄 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#files-and-documents">Files and documents</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/files-renderer/">File storage</a></td><td>uploads with signed URLs and thumbnails</td><td>○</td><td>S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/documents/">Documents</a></td><td>filed on records with category and expiry date</td><td>●</td><td>S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/document-draft/">Document drafts</a></td><td>fill a PDF template, edit it before it goes out</td><td>● *</td><td>PDF service, S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/signature/">Signatures</a></td><td>ask several people to sign one PDF</td><td>●</td><td>PDF service, S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/document-ingest-foundation/">Document ingest</a></td><td>text from PDFs and scans via a plug-in reader</td><td>○</td><td>A reader you plug in (OCR: Enterprise)</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/connectors-satellite/">Connectors</a></td><td>files from a customer's server reach the app</td><td>●</td><td>Satellite program at the customer, S3 bucket</td></tr>
<tr><td colspan="4"><h3>🧩 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#data-building-blocks">Data building blocks</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/custom-fields/">Custom fields</a></td><td>customers add their own fields to records</td><td>◐</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/tags/">Tags, folders and notes</a></td><td>tag, file into folders and note any record</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/form-draft/">Form drafts</a></td><td>half-filled forms are kept for later</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/field-approval/">Second-person approval</a></td><td>sensitive changes wait for a second person</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/ledger/">Ledger</a></td><td>double-entry bookkeeping, chart of accounts</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/waitlist/">Waitlist</a></td><td>public sign-up form with spam protection</td><td>●</td><td>Mail server</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/presence/">Presence</a></td><td>who else has the same record open</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-search/">Search</a></td><td>full-text search across your records</td><td>○</td><td>Meilisearch</td></tr>
<tr><td colspan="4"><h3>⚙️ <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#operations">Operations</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/admin-shell/">Admin area</a></td><td>workspaces for customer admins and operator</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/jobs/">Background jobs</a></td><td>runs your background jobs, with a run log</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/metrics-dashboards/">Metrics</a></td><td>your numbers on dashboards, per tenant or all</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/feature-toggles/">Feature toggles</a></td><td>switch a feature on or off without a deploy</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/cap-counter/">Usage limits</a></td><td>counts tenant usage against the plan's limit</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/readiness/">Setup check</a></td><td>what a new tenant still has to configure</td><td>●</td><td></td></tr>
<tr><td colspan="4"><h3>💳 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#billing">Billing</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/billing-plans-and-checkout/">Subscriptions and plans</a></td><td>checkout, plans that unlock features and limits</td><td>●</td><td>Payment provider</td></tr>
<tr><td colspan="4"><h3>🛡️ <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#compliance-and-gdpr">Compliance and GDPR</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/audit/">Audit log screen</a></td><td>filterable screen over the change history</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/user-data-rights/">Data export and erasure</a></td><td>users request a data export or deletion</td><td>●</td><td>S3</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/data-retention/">Retention rules</a></td><td>how long records are kept, with law presets</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/tenant-lifecycle/">Tenant deletion</a></td><td>delete tenants after a grace period</td><td>○</td><td>Mail server</td></tr>
<tr><td colspan="4"><h3>🌐 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#public-pages-and-support">Public pages and support</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/content-seo/">Public pages</a></td><td>tenant-edited pages, imprint, privacy, sitemap</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/feature-reference/branding/">Branding</a></td><td>logo, colours and title per tenant</td><td>●</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/bundled-features/helpdesk/">Helpdesk</a></td><td>contact widget and an inbox for your team</td><td>●</td><td>Mail server, S3</td></tr>
<tr><td colspan="4"><h3>🤖 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#ai">AI</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/ai/assistant/">Assistant</a></td><td>answers from your data, proposes changes</td><td>●</td><td>Model API key</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/ai/reference/ai-foundation/">AI connections</a></td><td>each tenant connects its own model and key</td><td>●</td><td>Model API key</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/ai/reference/ai-pipeline/">AI pipelines</a></td><td>multi-step generation with versioned prompts</td><td>●</td><td>Model API key</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/ai/reference/ai-extract/">Extract and triage</a></td><td>data out of documents, sorts incoming messages</td><td>○</td><td>Model API key</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/guides/mcp-server/">MCP server</a></td><td>outside agents use your app's actions as tools</td><td>○</td><td></td></tr>
<tr><td colspan="4"><h3>🎮 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#games">Games</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-purchases/">One-time grants</a></td><td>gifts and purchases credited exactly once</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-community/">News with gifts</a></td><td>player announcements, with a gift to collect</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-community/">Sanctions</a></td><td>warnings, mutes and bans for players</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-community/">Friends and reports</a></td><td>friends, blocking and reporting players</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-community/">Player names</a></td><td>name rules, word filter, look-alikes</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-community/">Daily streaks</a></td><td>runs of days, with saves for missed ones</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-ad-reward/">Rewarded ads</a></td><td>video ads, confirmed by the ad network</td><td>○</td><td>AdMob</td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/samples/recipes-game-purchases/">Store purchases</a></td><td>in-app purchases and refunds via both stores</td><td>○</td><td>Apple and Google developer accounts</td></tr>
<tr><td colspan="4"><h3>💼 <a href="https://docs.kumiko.rocks/en/features-at-a-glance/#enterprise">With an Enterprise licence</a></h3></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/enterprise/document-ingest-provider-liteparse/">OCR and layout parsing</a></td><td>reads scanned and complex PDFs</td><td>○</td><td></td></tr>
<tr><td><a href="https://docs.kumiko.rocks/en/enterprise/document-ingest-provider-einvoice/">E-invoices</a></td><td>reads XRechnung into an invoice record</td><td>○</td><td></td></tr>
</table>

Imports and packages for every row: [Features at a glance](https://docs.kumiko.rocks/en/features-at-a-glance/). What Kumiko leaves to you: [Limits and non-goals](https://docs.kumiko.rocks/en/concepts/limits-and-non-goals/). Native iOS and Android screens: [Native coverage](https://docs.kumiko.rocks/en/concepts/native-coverage/).

<!-- features-at-a-glance:end -->

## Start an app with an assistant

You need [Bun](https://bun.sh/) 1.4.5 or newer, [Docker](https://www.docker.com/) for Postgres and Redis (ports 4173, 5432 and 6379 free) and a model that supports tool calling: Anthropic, OpenAI or another OpenAI-compatible service. The API key goes into a screen of your app. Kumiko itself costs nothing; you pay your model provider.

With `--yes` the new app already contains the assistant, so there is nothing to build in. Without it, `bun create kumiko-app@next my-app` opens a picker for the bundled features, with "AI assistant" preselected. Creating the app also writes a `.env` with fresh secrets, so you edit no file before the first start.

```bash
bun create kumiko-app@next my-app --yes
cd my-app
bun install
docker compose up -d --wait
bun dev
```

Open `http://localhost:4173` and sign in as `admin@my-app.local` / `changeme`. Then connect a model:

1. Open **AI providers** and press **Add provider**. Pick Anthropic, OpenAI or OpenAI-compatible, give the connection a name, paste your API key and press **Save**. OpenAI-compatible also asks for an address, including its path: for OpenRouter that is `https://openrouter.ai/api/v1`.
2. Open **Standard models**, choose the connection and a model for **Text** and press **Save changes**.
3. Open the assistant with the button in the header or with `Cmd+K` / `Ctrl+K`.

A local server such as Ollama works too: add `KUMIKO_AI_ALLOW_LOOPBACK_ENDPOINTS=true` to `.env`, restart `bun dev`, then pick OpenAI-compatible with `http://localhost:11434/v1` and no key. Start with a hosted model: Claude Sonnet 5.6 through OpenRouter answered both requests below for about 11 US cents in our test. A 9B model on a laptop (Qwen 3.5 9B) gave no usable answer within the two minutes per model call in our test.

Add a domain feature later with `bun kumiko add feature product-catalog`.

Ask `Which tasks exist?`. The assistant reads the demo tasks and names them, such as "Welcome to Kumiko" and "Try editing me". Then ask `Add a task called Order coffee`. You get the "What will happen" card, and the task is created after you press **Create**. The screens follow your browser language; in German they read "KI-Anbieter", "Das wird gemacht" and "Anlegen".

`@next` is the preview build: the AI packages are new and part of the regular version from 0.431.0. Kumiko is pre-1.0.

## See it without a key

The [service desk example](samples/recipes/ai-agent-basic) runs on a mock model. **Without a key it understands one prepared sentence, `Close this ticket`.** Anything else gets a fixed reply saying that no model was called.

The demo uses the framework repo's containers on their own ports (Postgres 15432, Redis 16379, app 4190), so it can run next to your own app.

```bash
git clone https://github.com/CosmicDriftGameStudio/kumiko-framework.git && cd kumiko-framework
bun install
docker compose up -d postgres redis
cd samples/recipes/ai-agent-basic
bun run demo
```

Open `http://localhost:4190`, sign in as `admin@service-desk.test` / `service-desk-demo`, open a ticket, open the assistant and send `Close this ticket`. An approval card appears. After **Apply** the ticket is closed.

## What it does

Kumiko is more than the assistant. It is a framework for the whole business app in TypeScript, backend and UI. You describe the domain and get the pieces below, with the code in your own repo.

You get, for free:

- Tenant scoping: every entity is tenant-scoped by default.
- An audit trail: every write appends to the event log, and you can run time-travel queries against it.
- Auth and sessions with email/password, JWT and role-based access, down to single fields and rows.
- Personal data encrypted per person, with GDPR export and erasure you switch on.
- Bundled features for auth, mail, files, billing, jobs, delivery to email, push and chat channels, and more. `bun create kumiko-app` lets you pick the ones you need.
- Realtime updates over SSE, delivered by the async event-dispatcher.
- A schema-driven UI: lists, forms, record pages and dashboards declared with `r.screen`, custom screens where you need them.
- Boot validation: an inconsistent declaration stops the app with a message that names the fix.
- An assistant in the app that answers from your data and proposes changes for approval (the AI packages below). It can also prepare drafts in the background and rebuild a document template from a PDF.
- Strict types throughout, without `any` or magic strings.

## Describe your data

In Kumiko you describe your data as entities and group them into features:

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
    descriptions: {
      create: "Creates a task.",
      update: "Updates a task.",
      delete: "Deletes a task.",
    },
  });
});
```

`r.crud` creates the handlers that read and write tasks. The assistant can list, search and read these tasks without further code. It can create, update and delete them only for the actions named in `descriptions`, and then each change waits for **Apply**. Every text field states whether it holds personal data. A field without that stance fails at boot.

In `my-app` this is `src/features/tasks/feature.ts`. Edit it and `bun dev` restarts, creates new tables and adds new optional fields (a new required field without a default stops the start). For production run `bun run schema:generate add-task-fields`, commit the migration and run `bun run schema:apply`. Then ask `Which tasks exist?` in the chat.

## Let the assistant work on your data

A handler is a function that reads or writes your data. Give it a `description` and the assistant can use it. `agent.risk` (`low`, `mid` or `high`) says how careful it has to be. From the service desk example in [`samples/recipes/ai-agent-basic/src/`](samples/recipes/ai-agent-basic/src/), shortened:

```typescript
// handlers/ticket-close.write.ts
const ticketCloseActionSchema = z.object({
  id: z.uuid(),
  version: z.number(),
  status: z.literal("closed").default("closed"),
});

export const ticketCloseHandler = defineWriteHandler({
  name: "ticket:close",
  schema: ticketCloseActionSchema,
  handler: async (event, ctx) =>
    transitionTicket(event.payload, "closed", ["open"], event.user, ctx.db),
  access: writeAccess,
  description: "Close a support ticket by id once the customer issue is resolved.",
  agent: { risk: "mid" },
});

// feature.ts: register the handler in your feature
export const serviceDeskFeature = defineFeature(FEATURE_NAME, (r) => {
  r.writeHandler(ticketCloseHandler);
});

// run-config.ts: mount the assistant next to the feature
import { createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";

// The AI features it needs are listed in docs/guides/ai-wiring.md
export const APP_FEATURES = [serviceDeskFeature, createAiAgentFeature()];
```

In `my-app`, your own handlers go into a feature under `src/features/`, such as `src/features/tasks/`.

The same example marks `ticket:purge` with `agent: { risk: "high" }`, so it can never run without a confirmation.

## What the assistant may do

- **It sees only what the user may read.** It can list, search and read every such entity. Your own handlers need a `description` first, and `agent: { expose: false }` hides an entity or handler.
- **It acts as the signed-in user**, with that user's roles, inside that user's tenant (one customer's workspace).
- **It asks before it writes.** Nothing changes until you press **Apply** (**Create** when it only adds records), apart from low-risk drafts a developer [marks as such](docs/guides/ai-wiring.md#when-the-assistant-asks). A link "Run without asking from now on" is opt-in: it appears on the card only when the developer mounts the edit add-on and an admin switches the assistant to edit mode, and it saves an exception for the user who clicks it. High-risk, public, paid, irreversible and outbound steps never offer it. An app from `bun create kumiko-app` comes without it.
- **It is logged and capped.** Every tool call and model call is recorded. Each tenant has a monthly token limit, 1,000,000 by default.
- **Data goes to your model provider**, personal fields included. You cannot exclude single fields from the assistant, only whole entities or handlers. So hide the entity or run your own model.

## The AI packages

All eight are MIT, pre-1.0 and on npm, as a preview (`@next`) until 0.431.0 is out. Keep every `@cosmicdrift/*` package on the same version.

| Needed for the assistant | What it does |
|---|---|
| [`@cosmicdrift/kumiko-ai-agent`](packages/ai-agent/README.md) | The assistant: chat window, tool calls and approval cards |
| [`@cosmicdrift/kumiko-ai-foundation`](packages/ai-foundation/README.md) | Model connections, API keys and usage records |
| [`@cosmicdrift/kumiko-prompt-store`](packages/prompt-store/README.md) | Versioned prompts that an operator can edit |
| [`@cosmicdrift/kumiko-ai-provider-anthropic`](packages/ai-provider-anthropic/README.md) | Claude models (one provider package is enough) |
| [`@cosmicdrift/kumiko-ai-provider-openai-compat`](packages/ai-provider-openai-compat/README.md) | OpenAI, Ollama, vLLM, llama.cpp and OpenRouter |

| Extra | What it does |
|---|---|
| [`@cosmicdrift/kumiko-ai-tasks`](packages/ai-tasks/README.md) | Extracts data from documents and sorts incoming messages |
| [`@cosmicdrift/kumiko-ai-pipeline`](packages/ai-pipeline/README.md) | Settings and trial runs for AI steps you define in code |
| [`@cosmicdrift/kumiko-oauth-server`](packages/oauth-server/README.md) | Lets MCP clients sign a user in with OAuth |

More on the setup: [Wiring up AI](docs/guides/ai-wiring.md), [ai-triage](samples/recipes/ai-triage) and [field-service-mobile](samples/recipes/field-service-mobile).

## Game packages

MIT, pre-1.0, released in the same version as the framework.

| Package | What it does |
|---|---|
| [`@cosmicdrift/kumiko-gaming-ads`](packages/gaming-ads/README.md) | Rewarded video ads: the reward is granted only after AdMob confirmed the video |
| [`@cosmicdrift/kumiko-gaming`](packages/gaming/README.md) | One-time grants to players, player name filter, streaks, sanctions, news with gifts, friends, blocks and reports |
| [`@cosmicdrift/kumiko-gaming-payment`](packages/gaming-payment/README.md) | Apple and Google purchase verification and the purchase flow in the app |

## Add the assistant to an existing app

You add four packages, a few lines in three files (`src/run-config.ts`, `src/client.tsx`, `src/styles.css`) and a migration. Every `@cosmicdrift/*` package has to be on the same version, so move the ones you already have to `@next` too.

```bash
bun add \
  @cosmicdrift/kumiko-ai-agent@next \
  @cosmicdrift/kumiko-ai-foundation@next \
  @cosmicdrift/kumiko-prompt-store@next \
  @cosmicdrift/kumiko-ai-provider-anthropic@next
```

For OpenAI-compatible services add `@cosmicdrift/kumiko-ai-provider-openai-compat@next` instead or as well. The command only installs. The full steps (features in `run-config.ts`, two lines in the client, the stylesheet, the migration) are in [Wiring up AI](docs/guides/ai-wiring.md#add-the-assistant-to-an-existing-app).

## Connect from outside: MCP

The assistant lives inside your app. Claude, Claude Code or n8n can also call your app from outside: the bundled `mcp-server` feature answers MCP with the handlers you release, using a personal access token. With [`@cosmicdrift/kumiko-oauth-server`](packages/oauth-server/README.md) a client signs the user in with OAuth, so nobody has to paste a token. See [Your app as an MCP server](docs/guides/mcp-server.md). The recipe [`mcp-sign-in`](samples/recipes/mcp-sign-in/README.md) shows the wiring.

## For coding agents

The framework package ships its own guide for coding agents: `node_modules/@cosmicdrift/kumiko-framework/AGENTS.md`. Next to it, `agents/` holds files generated from the framework source: an index of the bundled features, the API signatures of every entry point, the UI widgets, every boot rule and one tested example per concept. A guard fails the build when they drift from the source, so they match the installed version and an agent doesn't work from an API that no longer exists. Point your app's own `AGENTS.md` or `CLAUDE.md` at them.

To copy into Claude Code, Cursor or your app's `CLAUDE.md`:

```text
This is a Kumiko app. Before you write code, read
node_modules/@cosmicdrift/kumiko-framework/AGENTS.md and the files it names in agents/.
Use only the APIs listed there.
```

## Work on the framework itself

You need [Bun](https://bun.sh/) ≥ 1.4.5 and [Docker](https://www.docker.com/) for PostgreSQL, Redis, Meilisearch and an S3-compatible file store (RustFS).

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

<img src="docs/readme/show-pony-public-rsvp.png" width="640" alt="Show Pony: the public invite page, no account needed">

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

[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/CosmicDriftGameStudio/kumiko-framework/badges/.github/badges/coverage.json)](https://github.com/CosmicDriftGameStudio/kumiko-framework/actions/workflows/ci.yml) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-%E2%89%A51.4.5-black.svg)](https://bun.sh) [![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework) [![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework) [![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=CosmicDriftGameStudio_kumiko-framework&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=CosmicDriftGameStudio_kumiko-framework)

Kumiko is pre-1.0 and under active development. APIs may change between minor versions until 1.0 ([stability policy](docs/reference/stability-policy.md)).

A minor version already means a breaking change. The beta starts in January 2027: from then on, `latest` moves with a release train every two weeks and `next` carries a canary build of every merge to `main`. 1.0 is targeted for June 2027 ([plan](docs/plans/release-channels-beta-1.0.md)). Every breaking change ships with a migration note in its package changelog, indexed in [CHANGELOG.md](./CHANGELOG.md). In an app, `bunx kumiko-upgrade` lists what changed since your installed version and `--apply` runs the codemods.

Used in production at [publicstatus.eu](https://publicstatus.eu), [offlot.app](https://offlot.app), [cashcolt.kumiko.rocks](https://cashcolt.kumiko.rocks) and [timelinemurder.de](https://timelinemurder.de).

Since 0.428.0: native iOS and Android apps from the same schema as the web UI (see [What's new](#whats-new)).

## What's new

### Native iOS and Android app from the same schema

You write no second app for the phone. An empty app shell fetches the schema from the server and renders every declared screen with the platform's own controls. The same shell already runs two apps, publicstatus and Veridom. Web on the left, iPhone on the right, both from one schema (German UI):

| Web | iPhone |
|:---:|:---:|
| <img src="docs/readme/native-publicstatus-web.jpg" width="640" alt="publicstatus: new incident form on the web"> | <img src="docs/readme/native-publicstatus-iphone.jpg" width="200" alt="The same form in the iPhone app"> |
| <img src="docs/readme/native-veridom-web.jpg" width="640" alt="Veridom: lease contract on the web"> | <img src="docs/readme/native-veridom-iphone.jpg" width="200" alt="The same detail page in the iPhone app"> |

Lists, forms, sheets, dialogs, record pages and dark mode run natively. A hand-built screen gets a native version or an "Open on the web" page. Published since 0.428.0 as `@cosmicdrift/kumiko-renderer/native`, `/native-ios` and `/native-android`. What runs natively per screen and field type is on [Native coverage](https://docs.kumiko.rocks/en/concepts/native-coverage/), the way to a run on a device in [Kumiko mobile version](https://docs.kumiko.rocks/en/guides/mobile-version/).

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

## Join in

Kumiko is pre-1.0 and changes quickly. Help is welcome even if you're not a framework hacker.

Good ways to start:

- Walk through the [Show Pony tutorial](https://docs.kumiko.rocks/en/show-pony/) and open an issue if something confuses you. That counts as a docs fix.
- Pick a [recipe](samples/recipes/) close to your use case. A failing or missing recipe is a real bug.
- Docs, translations and screenshot drift in samples are always fair game.

Before a bigger PR, skim [CONTRIBUTING.md](./CONTRIBUTING.md) and open an issue for new features, so you don't build something we're already shipping.

Questions go to [GitHub Issues](https://github.com/CosmicDriftGameStudio/kumiko-framework/issues) or hello@kumiko.rocks. Help is best effort, without a set response time.

Every merged PR needs tests where they make sense; every new framework feature needs a recipe. By contributing, you agree your contributions are licensed under the same MIT terms (see [LICENSE](./LICENSE)).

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

## License

Kumiko is released under the [MIT License](./LICENSE). Build, run and sell anything with it, including hosted services. MIT applies from version 0.387.0; versions up to 0.386.0 carry BUSL-1.1 and stay under that license.

## Kumiko Studio

Want the app built for you? [Kumiko Studio](https://studio.kumiko.rocks) builds it on Kumiko.

© 2026 Marc Frost, Cosmic Drift Game Studio.
