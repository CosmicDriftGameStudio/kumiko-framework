# A field-service app for the phone (ai-agent)

A maintenance technician's app built for a 390 px screen: a start page that says what needs doing now, jobs as cards, a focused job file, and a "New" button that takes a note by voice, camera or keyboard. The assistant knows the open job, offers suggestions derived from it and proposes writes that the technician approves.

## What it shows

- **Focus shell.** One top bar, the content below, "New" as a floating button. Lists become cards, the job file is a focus screen with banner, next steps, key figures and tabs, all declared as ordinary Kumiko screens.
- **The "New" sheet.** A bottom drawer titled "New" with three large entries: Speak, Take a photo, Write. Taking a photo stores a `field-note` with the image on the open job. Speaking opens a full-screen capture; speaking and writing send their text to the assistant with the open job as focus, and with a real provider the answer is a plan card with three steps: write the note, order the spare part, queue a message to the customer. Each step can be switched off before "Apply", and only the chosen steps run. Without a text provider writing stores a plain note, so the path without AI is complete. Speaking appears only once a tenant has a transcription provider.
- **Real handlers behind the plan.** `field-note:create`, `part-order:create` and `customer-notice:create` are ordinary `r.crud` creates with an agent description and risk. The browser suite (`e2e/_helpers/field-service.ts`) scripts the mock provider to answer with all three in one response.
- **Assistant with context.** Suggestion chips come from the open record (start, complete, check the parts). Slash commands (`/today`, `/jobs`, `/note`) open a screen or a form.
- **Proposing is not doing.** The assistant proposes "complete this job" on an approval card; only "Apply" runs the handler.
- **Installable.** The app ships a manifest and icons and offers an install hint on the start page.

## When to reach for it

Any app whose users work away from a desk: technicians, caretakers, inspectors. Start here when the phone is the main screen and notes, photos and short questions matter more than forms.

## Working sample

This recipe includes a runnable app under `src/app/`. From the repo root, then from the recipe folder:

```bash
bun install
docker compose up -d
cd samples/recipes/field-service-mobile
TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:15432/kumiko_test \
REDIS_URL=redis://localhost:16379 \
JWT_SECRET=$(openssl rand -base64 32) \
KUMIKO_SECRETS_MASTER_KEY_V1=$(openssl rand -base64 32) \
KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION=1 \
FILE_STORAGE_PROVIDER=inmemory \
bun run src/app/server.ts
```

Then open `http://localhost:4192` in a phone-sized window and sign in as `tech@field-service.example` / `field-service-demo`. The browser suite under `e2e/` drives the same app with a scripted mock provider and renders screenshots as a theme and locale matrix.

### Without a model key

The demo starts on a mock provider (`src/demo-mock-provider.ts`) that answers every message with one fixed sentence saying that no model was called. **New > Write** therefore opens the assistant, shows that sentence and creates neither a note nor a plan. **Take a photo** and the job screens work as described. The browser suite under `e2e/` scripts the provider instead (`e2e/server.ts`).

### With a real provider

`ai-provider-openai-compat` is already mounted. Sign in as above, open `http://localhost:4192/main/connections` (the focus shell has no navigation entry for it), add a connection with your API key, then open `http://localhost:4192/main/standard-models` and pick that connection and a model for **Text**. Your choice overrides the `mock` default set in `src/app/boot.ts`. For Anthropic, mount `ai-provider-anthropic` in `src/mount.ts` as well.

If an assistant turn fails, the typed or dictated text stays in the conversation only and is not saved as a note.

## Wiring

`src/mount.ts` mounts the domain feature next to `createAiAgentFeature()` on the server, `src/client.ts` contributes the web half. `src/app/new-entry-launcher.tsx` and `src/app/new-entry-sheet.tsx` hold the "New" button and the sheet; they use `Drawer` with `side="bottom"` from `@cosmicdrift/kumiko-renderer/web`, the camera capture from `@cosmicdrift/kumiko-ai-agent/web` and the `field-note:create` handler. All texts are translations of the recipe (`src/i18n.ts`).

From the repo root; the tests need the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/field-service-mobile
```

## License

MIT, see [LICENSE](../../../LICENSE).
