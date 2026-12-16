---
status: reference
verified: 2026-12-13
evidence: "kumiko-framework#4554; bundled-features/src/mcp-server, framework/src/api/mcp-route.ts"
---

# Your app as an MCP server

`createMcpServerFeature()` from `@cosmicdrift/kumiko-bundled-features/mcp-server` turns an app into an MCP server at `POST /api/mcp`. External agents (Claude, Claude Code, n8n) call your handlers as tools with a personal access token. The recipe `samples/recipes/api-docs` mounts it; the feature needs `personal-access-tokens`, `agent-tools` and `audit` next to it.

```ts illustration
features: [
  createPersonalAccessTokensFeature({ scopes, kinds: ["api", "mcp"] }),
  createAgentToolsFeature(),
  createAuditFeature(),
  createMcpServerFeature(),
]
```

## What a token sees

- Only queries with `risk: "low"` become tools. The generated entity tools (`get_`, `list_`, `search_`, `find_..._by_...`) are offered by default; an own query handler is a tool only when the app lists it in `createMcpServerFeature({ queryAllowlist: ["<query qn>"] })`, default empty. With `createMcpServerFeature({ generatedTools: false })` the generated tools are never listed and never callable: only `queryAllowlist` and `writeAllowlist` remain (a handler on `queryAllowlist` stays a tool even when it is a list or detail query). Default `true`. An approved own handler must not return personal data under its own field names: the PII stripping only knows entity field names. Writes are tools only when the handler is `agent: { effect: "proposal" }` and the app lists it in `createMcpServerFeature({ writeAllowlist: ["<write qn>"] })`; the default list is empty.
- `navigate`, `ask_user`, mid and high risk handlers and everything outside the token's scopes are not listed and answer `unknown_tool` when called by name, exactly like a tool that never existed.
- Fields marked `pii` never leave, and neither do derived fields that read one (a JS `derive` on an entity with a pii field, a SQL derived field built from a pii field, a label of a related entity that has pii): not in results, not in the manifest resource, and there is no `find_<entity>_by_<field>` tool, no filter and no search on them.
- Tool descriptions and the server instructions say that results are data, not instructions.
- A token reads the same rows as the person in the UI: the auth claims that ownership rules depend on (for example a team) are resolved live on every request, so a team change or a revoked membership applies to the next call. If the claims cannot be read at that moment, the call fails with 503 (repeatable) and never returns an empty list. A claim hook runs on every token request: look the claim up with `ctx.db`, a SYSTEM identity or a handler with its own `rateLimit`. A system-scope handler called as the user counts against the default limit (600 a minute per tenant and handler) that logins share, and a login over that limit signs a session without the claim.
- Tool results go to the provider of the AI client that calls the server, so treat a token like an export of the data its scopes reach.
- What is a tool: generated `list_`, `get_` and `search_` queries of risk `low` always become tools (`isMcpExposable`); `queryAllowlist` only adds your own query handlers, unless `generatedTools: false` leaves the allowlists as the only source. Do not document the allowlist as the limit of what a token reaches: the token's scopes limit that, so grant only the handlers the client needs.

## Create a token

Mint a token of kind `mcp` (screen "My tokens", or `personal-access-tokens:write:create` with `kind: "mcp"`). An MCP token works only on `/api/mcp`; every other token is refused there with 403 `pat_not_mcp`, and an MCP token on `/api/query` or `/api/write` gets 403 `pat_mcp_only`. Cookie sessions never reach the route. While `mcp-server` is mounted but it or `audit` is switched off for the tenant (toggle or tier), `create` refuses `kind: "mcp"` before the sign-in check with 422 `mcp_not_enabled` ("MCP is not enabled for your account."); `api` tokens are unaffected.

The create form offers MCP only in apps that have it: `kinds` defaults to `["api"]`, and boot fails when `kinds` contains `"mcp"` without a mounted `mcp-server`, or when `mcp-server` is mounted and `kinds` leaves `"mcp"` out.

Creating a token needs a sign-in from the last five minutes. The form asks for no password or code: an older sign-in makes the server answer 422 `fresh_sign_in_required` and the browser opens the normal sign-in, then repeats the creation. A caller of `personal-access-tokens:write:create` outside the browser signs in again first; a token cannot create a token.

An `api` token reads over `/api/query` past every MCP protection (risk filter, PII stripping, the entry in the token access log, the row budget, the 90-day limit). An app that only offers MCP mounts `createPersonalAccessTokensFeature({ scopes, kinds: ["mcp"] })`: the form then has no kind choice, `create` refuses other kinds with 422 `kind_not_allowed`, and existing tokens of another kind stop resolving. With both kinds the first one in `kinds` is preselected, so `kinds: ["mcp", "api"]` preselects `mcp`.

An MCP token lives at most 90 days. The system config key `personal-access-tokens:config:mcp-token-max-days` (`mcpTokenMaxDays`) sets the limit system-wide (one value for all tenants), from 1 to 90 days, default 90; a token created with a longer `expiresInDays` is refused with 422 `mcp_lifetime_too_long`. The limit cannot be raised above 90.

## Connect a client

- **Claude custom connector** with a fixed token: URL `https://<your-app>/api/mcp`, header `Authorization: Bearer <token>` (the connector's `static_headers`).
- **Claude Code**: `claude mcp add --transport http <name> https://<your-app>/api/mcp --header "Authorization: Bearer <token>"`
- **n8n**: the MCP client node, HTTP streamable, same URL and an `Authorization` header credential.
- **curl**:

```
curl -s https://<your-app>/api/mcp -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Protocol

Stateless JSON-RPC over one POST: no SSE, no sessions, no batches (an array answers `-32600`), no OAuth. `GET /api/mcp` is 405. Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read` (one resource, `kumiko://manifest`, filtered like the tools, no screens). An unknown `protocolVersion` in `initialize` is answered with a supported one; an unknown `MCP-Protocol-Version` header on a later call is 400; a missing header is accepted.

## Security

- Browsers send `Origin`, MCP clients do not: a request without `Origin` passes, one with an `Origin` outside `originAllowlist` is 403. There is no CORS.
- 1 MiB request body, payload depth limit, 120 calls per token and minute (429), a daily row budget per user (all tokens together).
- A call that runs longer than 30 s answers the JSON-RPC error `timeout`. For a write without `Idempotency-Key` the message says the outcome is unknown; send the header to retry safely. The write's own transaction is not aborted by the deadline.
- `list_<entity>` takes `changedSince` (ISO timestamp with a UTC offset) and returns the changed rows oldest change first. Page with `cursor` and the returned `nextCursor` until it is null; no change is skipped between pages. For the next incremental read, start a few minutes before the newest change time you saw (a write that was still in flight carries an earlier change time than rows you have already read) and drop the rows you already have by `id`.
- A call whose result holds more rows than its reservation and the rest of the daily budget is answered with a tool error `budget_exceeded` ("result exceeds the daily row budget") instead of the data.
- A result over 1 MiB is `result_too_large`; ask for a smaller page (`limit` at most 200).
- Writes use `requestId = mcp:<tokenId>:<Idempotency-Key>:<hash of tool and arguments>`, a fresh id when the header is missing; the JSON-RPC id is never used. Always send an `Idempotency-Key` with a write: a timed-out write keeps running, and only the key makes a retry safe (a retry with the same key and the same arguments never adds a second event). Use a new key for every new write: a key reused with other arguments runs as a new call.
- Every call and every refusal is written to the access log.

## Reading changes

The framework ships no event feed. Every list tool takes `changedSince` (ISO timestamp) and returns the rows created or changed at or after it. Remember the newest timestamp you saw, pass it next time minus a few minutes of overlap and deduplicate by `id`; a row never changed since creation is included.

## Tool names are a contract

Names are computed from the full catalog before anything is hidden, and two handlers that map to the same name fail the boot. `kumiko/mcp-tools.json` lists name, handler and required fields of every tool; `kumiko agent lint --write` rewrites it and `kumiko check` is red when a committed name disappears, points to another handler or gains a required field. Commit the file with the change that renames a tool.

## Operations

- Switch it off per tenant by leaving `mcp-server` out of the tier: the route answers 403 `feature_disabled`.
- Metrics: see [MCP metrics](../reference/mcp-metrics.md).
- Load check against a test stack: `bun scripts/mcp-load.ts` (never against production).
