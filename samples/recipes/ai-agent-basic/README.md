# An in-app AI agent for your own feature (ai-agent)

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/CosmicDriftGameStudio/kumiko-framework?devcontainer_path=.devcontainer%2Fai-agent-basic%2Fdevcontainer.json&quickstart=1)

Click the badge, then **Create codespace**. The app starts by itself and is ready when the editor opens. If no browser tab opens, choose the **Ports** tab and click the address of port 4190.\
Sign in as `admin@service-desk.test` / `service-desk-demo`, open a ticket, open the assistant and send "Close this ticket".\
You need a GitHub account; the codespace uses your own free quota. No AI key and no local install.\
It stops by itself after 30 minutes without use. Delete it when you are done: [github.com/codespaces](https://github.com/codespaces), **...** next to the codespace, **Delete**.

### Change something

Open `src/screens.ts`, find `columns: ["subject", "status"]` in the ticket list and add `"number"`. Save: after a few seconds the page reloads. Sign in again and the list has a third column. Each save restarts the server with fresh demo data, so tickets and an AI provider you added are gone.

| You want to change          | File                                                           |
| --------------------------- | -------------------------------------------------------------- |
| Columns and form fields     | `src/screens.ts`                                               |
| The fields of a ticket      | `src/entities.ts`                                              |
| What the assistant may do   | `src/feature.ts`, `src/handlers/`, `src/tenant-permissions.ts` |
| What the approval card says | `resolveToolCallNotes` in `src/mount.ts`                       |

In a codespace the server writes its log to `/tmp/service-desk.log`; `tail -f /tmp/service-desk.log` in the terminal follows it. If the page stays away after a save, the log names the error; fix it, save again and the server comes back.

This is a development server with a throwaway database. How an app is built, deployed and checked in production is shown in the [production guide](https://docs.kumiko.rocks/en/guides/prod-bootstrap/).

## The app

A small service desk whose tickets an AI agent can search and, with a human
in the loop, close, but never purge. The domain feature stays ordinary
Kumiko; what makes it agent-usable is that each handler says what it does and
how dangerous it is, and that the tenant pre-decides which of those the agent
may propose at all.

## What it shows

- **Exposure is fail-closed.** A handler without `description` is invisible
  to the model, whatever roles the caller has. `src/feature.ts` and `src/handlers/` therefore
  carry a `description` on every handler, including the per-verb
  `descriptions` for the `r.crud`-generated create/list/detail, and a
  `description` on the entity itself so the agent can explain the schema.
- **Risk is declared, not inferred.** `ticket:close` is `agent: { risk: "mid" }`, `ticket:purge` is `"high"`. High risk is enforced, not
  decorative: `write:approve-always` refuses to create an `always` rule for
  it, so purging can never become unattended.
- **Mount both halves.** `src/mount.ts` puts `createAiAgentFeature()` next
  to the domain feature server-side, `src/client.ts` contributes
  `aiAgentClient()` to the web app.
- **Pre-seed the tenant's answers.** `src/tenant-permissions.ts` writes
  `ai-agent-permission` rules up front instead of waiting for the first
  "may I?" prompt. `never` beats everything and a tenant rule outranks a
  user rule, so the tenant-wide `never` on `ticket:purge` is a guardrail no
  user of that tenant can dial back.
- **Approval mode means proposing is not doing.** The integration test
  drives search -> clarify -> proposal over real SSE, asserts the ticket is
  still open at the proposal, and only `write:approve` actually runs it.

## When to reach for it

Any feature where a chat surface should be able to act on the user's records
rather than only talk about them: support desks, back-office queues, admin
consoles. Start here.

## Working sample

This recipe includes a runnable service-desk app under `src/app/`. From the repo root, then from the recipe folder:

```bash
bun install
docker compose up -d
cd samples/recipes/ai-agent-basic
bun run demo
```

`demo` sets fixed demo-only secrets and the ports of the repo's containers; a variable you export yourself wins. Provider keys such as `ANTHROPIC_API_KEY` are dropped, so the demo stays on the mock.

Then open `http://localhost:4190` and sign in as `admin@service-desk.test` /
`service-desk-demo`.

### Without a model key

The demo starts on a mock provider (`src/demo-mock-provider.ts`) that answers
with a fixed text saying that no model was called, apart from one scripted case.
Open a ticket, open the assistant and send "Close this ticket": an approval card
appears, and after you apply it the ticket is closed. The browser suite
under `e2e/` scripts the provider instead (`e2e/server.ts`) and renders
screenshots as a desktop/tablet/mobile × light/dark matrix.

### With a real provider

`ai-provider-anthropic` and `ai-provider-openai-compat` are already mounted. As
the admin above, open **AI providers**, add a connection with your API key, then
open **Standard models** and pick that connection and a model for **Text**. Your
choice overrides the `mock` default set in `src/app/boot.ts`.

In your own app, leave the mock out. `ticket:reply` sends mail to the address
stored on the ticket, never to one from the model's input, and its
`effect: "outbound"` means every send needs a confirmation and no `always` rule
can be set for it. A person sets the address when creating the ticket; the agent
can neither create tickets nor change the address.

## Window, conversations and photos

Window modes (docked, floating, minimized), the conversation list, camera
capture and attachments are described in
[the ai-agent README](../../../packages/ai-agent/README.md). The recipe mounts the
attachments feature, so all of them work in the sample app.

## Voice in, read aloud out

Transcription (push-to-talk) and read-aloud (a "Read aloud" button under every
assistant answer) are capabilities of the AI provider settings. Each stays
dormant until a tenant admin picks a connection and a model for it; the mic and
the button only appear once a provider resolves for the tenant.

1. Start the app and sign in as under "Working sample".
2. Open **AI providers** in the navigation and add a connection (see "AI
   connections" below), for example an OpenAI-compatible server such as a
   local Kokoro-FastAPI.
3. Open **Standard models** and choose a connection and a model for
   **Dictation** (speech input) and **Read aloud**. The model
   select lists only models of that connection that support the capability.
4. Reload, open the assistant and get an answer; "Read aloud" appears under it.

### Push-to-talk

With a transcribe provider configured the composer shows a mic button: click
it to start and stop, or hold Space (outside text fields) or the button itself
to talk only while held. A level meter shows the live input while recording.
"Send after dictation" in the assistant settings sends the transcript after a
short, cancellable delay; without it the transcript only lands in the input.

### Hands-free

Turn on "Offer hands-free mode" in the assistant settings. It needs both the
transcribe and the speech provider; then a hands-free button appears next to
the mic. The assistant listens, sends after a pause, reads the answer aloud and
listens again until you press the button again or Escape.

### Pop-out

In browsers with Document Picture-in-Picture (Chromium only) the panel header
has a pop-out button that moves the assistant into its own always-on-top
window; the main window shows a bubble that brings it back. Elsewhere the
button is absent.

A read-aloud budget is opt-in: pass `resolveSpeechBudget` to
`createAiFoundationFeature()` (characters per period, `limit: null` counts only).
Without it there is no limit.

## Approving a proposal

Every write the agent proposes lands on a card titled "What will happen". Each
step shows the handler title and, where the input holds more than ids, a toggle with the values; "Apply"
runs the plan, "Change something" sends it back to the agent, and "Run without
asking from now on" stores an `always` rule where the handler allows one. The
card describes consequences, never a risk level.

An app shapes the card per call with the `resolveToolCallNotes` option of
`createAiAgentFeature()`. The resolver gets the handler context, the user and
the proposed call and may return:

- `title`: an i18n key or literal of up to 80 characters. It replaces the
  handler title on the plan step, the confirmation card, the checklist and the
  lists of open and failed steps, so "Close ticket" can read "Close T-1042"
  as in this sample.
- `consequence`: `kinds` from `public`, `costs` and `irreversible` plus a
  `text` of up to 300 characters that the user reads. A call with a
  consequence gets its own confirmation card, is never approved automatically
  and allows no `always` rule. `kinds: []` keeps that own card but shows no
  badge, for a step that deserves its own confirmation without being public,
  costly or irreversible.
- `cost` and `preview` rows for what the step will spend or change.

A write handler that cannot run because inputs are missing can return their
names in `missing` (or `details.missing`; the field name is exported as
`AGENT_MISSING_INPUTS_FIELD`). The agent then asks the user for exactly those
inputs instead of guessing. Names must look like identifiers, at most 64
characters each and at most 20 per result.

## Streamed answers and the turn budget

With a provider that supports `chatStream` (Anthropic, and every
OpenAI-compatible text profile), the answer grows in its bubble
while the model is still writing. "Abort" stops it at any point. Technically,
`stream:turn` emits short-lived `{ frameType: "text-delta", text }` frames next
to the stored turns; web clients that read the stream themselves can tell them
apart with `isAgentTurnFrame` and `isAgentTextDeltaFrame` (type
`AgentStreamFrame`).

A whole turn, including every tool round, may take at most
`AGENT_TURN_BUDGET_MS` (300 seconds); a single model call still has its own
120 second deadline. When the budget runs out the turn ends with an error turn
(reason `agent.turn_budget_exceeded`) and the user reads "The answer took too
long. Please try again or phrase the question more briefly." Tests and special
deployments can pass a different budget through the loop dependencies.

Untrusted text never reaches a prompt as instructions. `fenceAsData(content, tag)` from `ai-foundation` wraps it in a tag such as `<message>` or
`<document_text>`, and the system prompt tells the model to treat the inside
as data. `ai-tasks` does this for triage (`TRIAGE_DATA_RULES`) and extraction
(`EXTRACT_DATA_RULES`).
Use the same helper when an app feeds mail bodies, uploads or form text into
its own prompts.

## Editing mail templates with the assistant

The recipe's `ticket-reply` notification is a mail template, and the agent can
edit and publish it. Ask for a change ("Change the subject of the ticket reply
to `Your ticket {{number}} is in progress` and add a note") and the plan card
lists one preview row per change: the new subject, the new paragraph and where
it goes. A patch with more than 50 rows shows 49 and a "More changes" row.

The recipe ships five mail templates (`ticket-reply`, `ticket-received`,
`ticket-closed`, `ticket-escalated`, `satisfaction-survey`) with a progress bar,
a table and a button, and three PDF templates: the DIN 5008 letter
`ticket-summary`, a `service-report` and a monthly `sla-report`. They sit in a
shared PDF layout and a shared mail layout with the demo company's letterhead.
The tenant's admins edit all of them, layouts included, in the same template
editor.

Applying writes a draft; the live template does not change yet. Publishing is
its own step with an irreversible consequence: the card shows the subject, the
preview text and an excerpt of the body, a link to the template in the mail or
PDF editor, and "Publish" or "Later".

These cards come from built-in notes for `patch-draft`, `publish` and
`publish-system`. An app that has its own `resolveToolCallNotes` combines both
with `chainedToolCallNotes`, so its notes cannot drop the built-in
`irreversible`.

### Preview with a real record

The template editor previews with sample values from the placeholder schema
by default. With the record preview mounted, "Choose a record" in the sample
values panel searches real tickets and fills the preview with one of them.

Three pieces wire it up:

1. The notification names the entity and maps placeholders to fields:
   `record: { entity: "ticket", map: { title: "subject", number: "number", status: "status" } }` (`src/ticket-mails.ts`).
2. The server mounts `createTemplateRecordPreviewFeature()` from
   `@cosmicdrift/kumiko-ai-agent/template-preview`; it needs
   `template-resolver` (`src/mount.ts`).
3. The web app adds `templateRecordPreviewClient()` from
   `@cosmicdrift/kumiko-ai-agent/template-preview/web`
   (`src/client.ts`).

The queries `template-record-preview:query:records` (up to 20 hits for a
search) and `template-record-preview:query:preview-record` run as the caller,
so the picker shows only records the user may read.

## Wiring

`ai-agent` requires `ai-foundation` (provider host), `tenant`, `config`,
`secrets`, `cap-counter` and `prompt-store`; mount an LLM provider plugin alongside
(`ai-provider-anthropic` in production; the demo mounts `src/demo-mock-provider.ts`,
the tests and `e2e/server.ts` the scriptable `ai-provider-mock`). The
integration test under `src/__tests__/` boots exactly the list in
`src/mount.ts` against real Postgres + Redis and scripts the provider, so
every agent claim above is proven rather than described. The connection and
EU/ZDR notes at the end describe `ai-foundation` and are covered by its own tests.
A web app must also point Tailwind's `@source` at `@cosmicdrift/kumiko-ai-agent/dist`, or the agent's classes are purged from the build.

From the repo root; the tests need the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/ai-agent-basic
```

## License

MIT, see [LICENSE](../../../LICENSE).

## AI connections and the EU/ZDR policy

`ai-foundation` stores a tenant's AI providers as connections. Each
connection has a kind (`anthropic`, `openai` or `openai-compatible`), an
address for compatible servers and its own API key. The key is a write-only
field: it is encrypted at rest and reads only say whether one is set. An
empty field on edit keeps the stored key, unless the address or type changed;
then the key must be entered again. The create and edit form is one `entityEdit`
screen, and the **Standard models** screen assigns a connection and a model to
each job (text, images, dictation, read-aloud). A SystemAdmin can also
provide platform connections with one key per vendor.

OpenRouter is an `openai-compatible` connection. Its `provider` routing
object is stored on the connection as `providerRouting` and sent with every
chat request, but only to `openrouter.ai` and its subdomains over https. The
fields are `zdr`, `data_collection` (`allow` or `deny`), `allow_fallbacks`,
`order` and `only`. The edit form does not expose them; send them in the
`providerRouting` field of `ai-foundation:write:ai-connection:create` or
`:update`.

The EU/ZDR policy fails closed. A connection marked `requireEuZdr` ("EU only,
zero data retention" in the form, shown for compatible connections) must be
`openai-compatible` and point at one of the allowed EU origins (default `https://eu.openrouter.ai`) and always
sends `zdr: true` and `data_collection: "deny"`. Saves and every resolve are
checked. Transcription runs through OpenRouter's JSON endpoint with that routing
(no live dictation); read-aloud cannot carry it and is refused with
`ai_foundation.connection_eu_zdr_request_not_routable`. To apply the policy to
every connection of the installation, pass `enforceEuZdr: true` to
`createAiFoundationFeature()`; `euZdrEndpoints` replaces the allowed origins.
The query `ai-foundation:query:connection-data-policy` returns a
connection's effective routing for feature gates.

## When text is not set up

Without a usable text model the assistant does not fail on the first prompt.
It shows a notice with the reason instead. A TenantAdmin or SystemAdmin gets a
button to the screen that fixes it; other users read that an admin has to set
this up.

A standard model comes from the first source that has a value: the tenant's
choice in **Standard models**, the SystemAdmin's default in **Platform
standard models**, then the app's environment (`AI_TEXT_CONNECTION`,
`AI_TEXT_MODEL` and the matching image and transcription variables). A tenant
on a platform connection cannot change model or effort; that is the operator's
choice.

| Reason              | Meaning                                                                                                                              | Fix                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `noModelSelected`   | No connection or model for text in any source.                                                                                       | Set one in a standard models screen or in the environment. |
| `noKey`             | The chosen platform connection has no key.                                                                                           | The SystemAdmin stores the key in **AI platform**.         |
| `noProviderCapable` | No mounted provider can do text.                                                                                                     | Mount a provider feature in the app.                       |
| `modelNotAllowed`   | The app limits the models a tenant may use on the platform key (`resolvePlatformModels`, often by plan) and this one is not allowed. | Pick an allowed model or change the app rule.              |
| `euZdrBlocked`      | EU/ZDR is required and the address is not an EU endpoint.                                                                            | Clear the OpenRouter address or use the EU one.            |
| `notConfigured`     | The connection is set up only in part.                                                                                               | Open it in **AI providers**.                               |

The button leads a SystemAdmin to **AI platform** for `noKey` and
`euZdrBlocked` and to **Platform standard models** otherwise. A TenantAdmin
lands on **Standard models**; for a platform problem the text says the
operator has to fix it.

App screens that use AI can show the same notice. `useTextSetupGap(enabled)`
from `@cosmicdrift/kumiko-ai-agent/web` returns `null` when text
works, or a `TextSetupGap` with `reason` and `adminCanFix`:

```tsx illustration
const gap = useTextSetupGap(true);
if (gap !== null) return <AgentSetupNotice gap={gap} />;
```

The full setup guide for operators, with the platform key, EU/ZDR and the
problem column of the provider list, is
[Wiring up AI](../../../docs/guides/ai-wiring.md).

## AI calls

**AI calls** (`ai-foundation:screen:ai-calls`, nav entry `ai-calls`) lists
every call of an AI model in the active tenant, newest first: time, function,
model, result, tokens in and out, and cost in USD. TenantAdmins and
SystemAdmins see it. Without a period it shows the last 30 days, and it loads
further pages while you scroll. Costs use the price on the day of the call and
stay empty when no price is stored for the model.

Two options of `createAiFoundationFeature()` adjust it:

```ts illustration
createAiFoundationFeature({
  aiCalls: {
    costs: "hidden",
    handlerLabels: {
      "billing:write:invoice:extract": {
        en: "Read invoice",
        de: "Rechnung auslesen",
        es: "Leer factura",
      },
    },
  },
});
```

`costs: "hidden"` removes the cost column and drops `costUsd`,
`reportedCostUsd`, `totalCostUsd` and `callsWithoutPrice` from the screen and
the query for every caller, SystemAdmin included; token figures stay. The
default is `"shown"` (`DEFAULT_AI_CALLS_COSTS`). `ai-pipeline` has the same
switch: `createAiPipelineFeature(steps, { costs: "hidden" })`.
`handlerLabels` names the app's handlers in the "Function" column, keyed by
qualified handler name; a handler without a label shows its name.

The query `ai-foundation:query:ai-calls` returns pages (`limit` default 50,
at most 200) with a `nextCursor`; `from` and `to` are optional. Its
`aggregate` covers the newest 10,000 calls and sets `truncated` beyond that.
A SystemAdmin reading another tenant's calls is recorded as a cross-tenant
read.

## System check

`ai-foundation` adds probes to the
framework's **System check** (`/main/system-check`). "Start check" runs every
free probe; the paid one has its own button, "Test AI extraction · about 1 cent",
which only the operator sees. A failed row links to the screen that fixes it, and the texts
reuse the reasons of the provider list.

| Probe                     | Area | Scope        | What it checks                                                                                                                     |
| ------------------------- | ---- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `ai-connections`          | AI   | tenant, free | Every connection of the tenant answers and lists models.                                                                           |
| `ai-standard-models`      | AI   | tenant, free | Each standard model is offered by its connection and allowed for the tenant's tier.                                                |
| `ai-platform-connections` | AI   | system, free | The platform connections with a key.                                                                                               |
| `ai-extract-test-invoice` | AI   | tenant, paid | Extracts a test invoice and compares supplier, date and total (60 second timeout). Skipped for tenants on the platform connection. |

The probes come with the feature; mounting `ai-foundation` next to the
readiness feature is all it takes. They
write nothing besides the run entry. A TenantAdmin sees the rows of the own
tenant, the SystemAdmin also the system probes.
