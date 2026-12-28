# AI-triaged inboxes (ai-triage)

Classify incoming requests against your own action catalogue. A small
ticket-triage feature stores support tickets; one write-handler bridges into the
`ai-triage` feature from `@cosmicdrift/kumiko-ai-tasks` via `ctx.dispatch.query`, hands it the catalogue this
feature owns, and stores the model's category plus its best action suggestion
for review — executing an action stays a human decision.

## What it shows

- **The catalogue is the contract** — `ai-triage` is domain-agnostic and only
  proposes action types from the list the caller supplies. Defining
  `TICKET_ACTIONS` in this feature is the whole integration step; the test
  asserts the catalogue reaches the model.
- **The model call stays outside the transaction** — it runs in the handler's
  `beforeTransaction` phase, so a slow provider holds no database connection.
  The handler only stores the result, against the ticket version the model
  read.
- **Persist the decision, return the evidence** — the request keeps the
  category and the single top suggestion (what you query later); the full
  ranked list rides back on the write response via `withResponseData` (what
  you render once).
- **Handling the result union explicitly** — `triage` is persisted for
  review, `clarify` hands the model's question back as a structured `422`
  (request untouched), `error` rejects without storing anything.
- **Per-tenant prompt tuning, no deploy** — saving a revision of the
  `ai-triage:system` prompt (`prompt-store:write:edit`) changes what reaches the
  LLM provider on the next call; the integration test asserts the revision
  arrives verbatim.

## When to reach for it

Any shared inbox where requests need routing before anyone acts — support desks,
operations queues, tenant communication.

## Wiring

`ai-triage` requires `ai-foundation` (provider host), `config`, and
`prompt-store`; mount an LLM provider plugin (`ai-provider-anthropic`,
`ai-provider-openai-compat`, or a mock in tests) alongside. The integration
test under `src/__tests__/` boots that exact stack against real Postgres +
Redis and scripts the provider, so every assertion above is proven, not
described.

From the repo root; the tests need the Postgres and Redis from `docker-compose.yml`:

```bash
bun install
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/ai-triage
```

## License

MIT, see [LICENSE](../../../LICENSE).
