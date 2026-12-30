# AI agent with human in the loop example

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/CosmicDriftGameStudio/kumiko-framework?devcontainer_path=.devcontainer%2Fai-agent-basic%2Fdevcontainer.json&quickstart=1)

Click the badge, then **Create codespace**. The app starts by itself and is ready when the editor opens. If no browser tab opens, choose the **Ports** tab and click the address of port 4190.\
Sign in as `admin@service-desk.test` / `service-desk-demo`, open a ticket, open the assistant and send "Close this ticket".\
You need a GitHub account; the codespace uses your own free quota. No AI key and no local install.\
It stops by itself after 30 minutes without use. Delete it when you are done: [github.com/codespaces](https://github.com/codespaces), **...** next to the codespace, **Delete**.

The built-in demo model only reacts to a request to close the ticket you have open. A real model also understands a free sentence such as "Close the printer ticket", as in the screenshots of this sample.

### Change something

Open `samples/recipes/ai-agent-basic/src/screens.ts` (path from the repository root), find `columns: ["subject", "status"]` in the ticket list and add `"number"`. Save: after a few seconds the page reloads. Sign in again and the list has a third column. Each save restarts the server with fresh demo data, so tickets and an AI provider you added are gone.

To change the assistant itself, open `samples/recipes/ai-agent-basic/src/mount.ts` and replace `"Close"` in `CLOSE_STEP_TITLE` with `"Close for good"`. Save, sign in, open a ticket and send `Close this ticket`: the approval card shows your text.

| You want to change          | File                                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Columns and form fields     | `samples/recipes/ai-agent-basic/src/screens.ts`                                                                                                             |
| The fields of a ticket      | `samples/recipes/ai-agent-basic/src/entities.ts`                                                                                                            |
| What the assistant may do   | `samples/recipes/ai-agent-basic/src/feature.ts`, `samples/recipes/ai-agent-basic/src/handlers/`, `samples/recipes/ai-agent-basic/src/tenant-permissions.ts` |
| What the approval card says | `resolveToolCallNotes` in `samples/recipes/ai-agent-basic/src/mount.ts`                                                                                     |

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
  "may I?" prompt. The strictest matching rule wins (`never`, then
  `ask`, then `always`), so no user can relax the tenant-wide `never` on
  `ticket:purge`.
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

The recipe mounts the attachments feature, so window modes, the conversation
list, camera capture and attachments all work. See
[The Assistant](https://docs.kumiko.rocks/en/ai/assistant/#window-and-conversations) and
[Attachments](https://docs.kumiko.rocks/en/ai/assistant/#attachments).

## Voice in, read aloud out

Open **AI providers**, add a connection that can transcribe and speak, then pick
it for **Dictation** and **Read aloud** on **Standard models**. Reload: the
assistant shows a microphone, and **Read aloud** under each answer. Push-to-talk,
hands-free, budgets: [Voice](https://docs.kumiko.rocks/en/ai/assistant/#voice).

## Approving a proposal

Every write the agent proposes lands on a card titled "What will happen", and
nothing runs before **Apply**. In this sample `resolveToolCallNotes` in
`src/mount.ts` turns "Close ticket" into "Close T-1042".

- [Permissions, card answers and card options](https://docs.kumiko.rocks/en/ai/assistant/#permissions-the-way-claude-code-does-them)
- [Make your app agent-ready: risk levels and rules](https://docs.kumiko.rocks/en/guides/ai-agent-ready/)

## Editing mail templates with the assistant

The recipe ships five mail templates (`ticket-reply`, `ticket-received`,
`ticket-closed`, `ticket-escalated`, `satisfaction-survey`) and three PDF
templates (`ticket-summary`, `service-report`, `sla-report`) in a shared layout.
The tenant's admins edit them in the template editor, and so can the agent: ask
"Change the subject of the ticket reply and add a note". The card lists one row
per change (more than 50 rows show as 49 plus "More changes"). **Apply** writes a
draft. Publishing is a second, irreversible step with its own card.

To preview with a real ticket, see
[Preview mail templates with a real record](https://docs.kumiko.rocks/en/ai/assistant/#preview-mail-templates-with-a-real-record).

## Wiring

To add the assistant to your own app, follow
[Existing app](https://docs.kumiko.rocks/en/ai/quickstart/#existing-app). This recipe boots the feature
list in `src/mount.ts`; the demo mounts `src/demo-mock-provider.ts`, the tests
the scriptable `ai-provider-mock`. From the repo root, the tests need the
Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/ai-agent-basic
```

## Running it

- [Models and costs](https://docs.kumiko.rocks/en/ai/models-and-costs/): pick a model, limits, the **AI calls** screen. The demo leaves it out of the menu; open `/main/ai-calls`
- [Wiring up AI](https://docs.kumiko.rocks/en/guides/ai-wiring/): platform keys, setup notices, system check
- [LLM providers](https://docs.kumiko.rocks/en/ai/providers/): connections, EU only and zero data retention

## License

MIT, see [LICENSE](../../../LICENSE).
