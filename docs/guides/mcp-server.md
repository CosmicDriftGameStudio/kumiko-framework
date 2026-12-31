---
status: reference
verified: 2026-12-16
evidence: "kumiko-framework#4554; bundled-features/src/mcp-server, framework/src/api/mcp-route.ts"
---

# Your app as an MCP server

Claude, Claude Code or n8n can read your app's data and use it as tools, with a personal access token.

<a id="get-started"></a>

<a id="1-switch-it-on"></a>

```ts illustration source="samples/recipes/mcp-sign-in/src/tokens-only.ts" {8,13}
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";

export const mcpFeatures = [
  createPersonalAccessTokensFeature({
    scopes: { orders: { label: "Orders", read: ["orders:query:order:*"] } },
    kinds: ["mcp", "api"],
  }),
  createAgentToolsFeature(),
  createAuditFeature(),
  createMcpServerFeature(),
];
```

The app now answers MCP at `POST /api/mcp`. A scope (here `orders`) names what a token may reach. A client can only read unless you allow [suggestions](#allow-suggestions).

<a id="2-create-a-token"></a>

## Create a token

Open "My tokens", press "Create a new token", choose "AI tools such as Claude or n8n (MCP)" and the scopes. Copy the token: it starts with `kmcp_` and is shown once. Use an account that has only the rights the client needs.

The screen needs `personalAccessTokensClient()` from `@cosmicdrift/kumiko-bundled-features/personal-access-tokens/web` in your `clientFeatures`. It has no menu entry of its own. Add one inside your `defineFeature`:

```ts illustration {1}
r.nav({ id: "api-tokens", label: "my-app:nav.apiTokens", screen: "personal-access-tokens:screen:api-tokens" });
r.translations({ keys: { "my-app:nav.apiTokens": { de: "Meine Tokens", en: "My tokens" } } });
```

## Connect a client

With Claude Code:

```bash
claude mcp add --transport http my-app https://<your-app>/api/mcp --header "Authorization: Bearer <token>"
```

Then ask about data in the scope, for example "Which orders do we have?".

**Tool results go to the provider of the AI client.** Treat a token like an export of the data its scopes reach.

## Allow suggestions

A client can propose a change that a person still approves in your app. Declare the handler with `agent: { risk: "low", effect: "proposal" }`, then name it in the scope and in `writeAllowlist`.

```ts illustration {6,11}
createPersonalAccessTokensFeature({
  scopes: {
    orders: {
      label: "Orders",
      read: ["orders:query:order:*"],
      write: ["orders:write:order:suggest-discount"],
    },
  },
  kinds: ["mcp", "api"],
});
createMcpServerFeature({ writeAllowlist: ["orders:write:order:suggest-discount"] });
```

## Let users sign in instead of pasting a token

Add the OAuth server. The recipe [`mcp-sign-in`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/mcp-sign-in) shows the wiring.

## Details

<details>
<summary>Required features, scope patterns, write rules and tiers</summary>

`mcp-server` needs `personal-access-tokens`, `agent-tools` and `audit` next to it. A scope names the handlers a token may reach.

A pattern has the form `<feature>:query:<entity>:<action>`. `orders:query:order:*` lets the token call every query of the entity `order` in the feature `orders`, such as `list` and `detail`. Only a `*` at the end is a wildcard.

**Writing.** Out of the box a client can only read. The only writes it can get are suggestions that a person still approves in your app. Such a handler declares `agent: { risk: "low", effect: "proposal" }`, and you allow it by name in two places (see [Allow suggestions](#allow-suggestions)).

If your app has tiers, add `mcp-server` and `audit` to the tiers that may use MCP.

</details>

<a id="3-connect-a-client"></a>

<details>
<summary>Connecting Claude on web and desktop, and n8n</summary>

**Claude** (web and desktop): add a custom connector with the URL `https://<your-app>/api/mcp`. The dialog differs between accounts:

- With a choice for the sign-in method, take "API key", paste the token and send it as `Authorization: Bearer`.
- Without "API key" as a choice, take "No sign-in", open "Request headers" (in some dialogs under "Advanced") and add `Authorization` with the value `Bearer <token>`.

On Team and Enterprise plans an Owner adds the connector for the whole organization. Every member then uses this one token and sees what its owner may see. Claude's own guide shows the dialog: [Authenticate with request headers](https://claude.com/docs/connectors/custom/add-unlisted#authenticate-with-request-headers).

To let users sign in instead of pasting a token, add the OAuth server: the recipe [`mcp-sign-in`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/mcp-sign-in) shows the whole wiring.

**n8n**: the MCP client node with HTTP Streamable, the same URL and an `Authorization` header credential.

Ask about data the scope covers, for example "Which orders do we have?". With the `orders` scope Claude calls the list tool for orders and answers from the rows.

</details>

<a id="4-ask-the-first-question"></a>

<details>
<summary>The client shows no tools: how to check the server</summary>

If the client shows no tools, ask the server directly:

```bash
curl -s https://<your-app>/api/mcp -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

| Answer | Cause |
| --- | --- |
| 403 `pat_not_mcp` | The token is not of kind `mcp` |
| 403 `feature_disabled` | `mcp-server` or `audit` is switched off for the tenant (tier or toggle) |
| An empty tool list | No low-risk query is covered by both the scopes and the roles of the token's owner, or `generatedTools` is `false` and the allowlists are empty |

</details>

<a id="try-it-in-the-sample-app"></a>

<details>
<summary>Try it in the sample app of the framework repository</summary>

The sample app `samples/apps/use-all-bundled` in the framework repository has MCP switched on, with a `ledger` scope. In a checkout of the repository:

```bash
bun install
docker compose up -d postgres redis
cd samples/apps/use-all-bundled
export DATABASE_URL=postgresql://kumiko:kumiko@localhost:15432/kumiko_dev
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:15432/kumiko_test
export REDIS_URL=redis://localhost:16379
[ -f .env.dev-secrets ] || printf 'export JWT_SECRET=%s\nexport KUMIKO_SECRETS_MASTER_KEY_V1=%s\n' "$(openssl rand -base64 48)" "$(openssl rand -base64 32)" > .env.dev-secrets
source .env.dev-secrets
bun run dev
```

Keep `.env.dev-secrets` across restarts: with new values, data encrypted before can no longer be read and every session becomes invalid. Sign in at `http://localhost:4186` as `admin@kumiko.dev` with the password `kumiko-admin`, then [create a token](#create-a-token): "My tokens" is in the menu under Administration, the scope is "Ledger (read)". The ledger starts empty, so a first question is answered with "no transactions"; the client still lists and calls the tools. The MCP address is `http://localhost:4186/api/mcp`. Claude Code and curl reach it from your machine; Claude on the web needs a public address.

</details>

<a id="what-a-token-sees"></a>

<details>
<summary>What a token sees: tools, personal data, permissions</summary>

- Only queries with `risk: "low"` become tools. The generated entity tools (`get_`, `list_`, `search_`, `find_..._by_...`) are offered by default; an own query handler is a tool only when the app lists it in `createMcpServerFeature({ queryAllowlist: ["<query qn>"] })`, default empty. With `createMcpServerFeature({ generatedTools: false })` the generated tools are never listed and never callable: only `queryAllowlist` and `writeAllowlist` remain (a handler on `queryAllowlist` stays a tool even when it is a list or detail query). Default `true`. An approved own handler must not return personal data under its own field names: the PII stripping only knows entity field names. Writes are tools only when the handler is `agent: { effect: "proposal" }` and the app lists it in `createMcpServerFeature({ writeAllowlist: ["<write qn>"] })`; the default list is empty.
- `navigate`, `ask_user`, mid and high risk handlers and everything outside the token's scopes are not listed and answer `unknown_tool` when called by name, exactly like a tool that never existed.
- Fields marked `pii` never leave, and neither do derived fields that read one (a JS `derive` on an entity with a pii field, a SQL derived field built from a pii field, a label of a related entity that has pii): not in results, not in the manifest resource, and there is no `find_<entity>_by_<field>` tool, no filter and no search on them.
- Tool descriptions and the server instructions say that results are data, not instructions.
- A token reads the same rows as the person in the UI: the auth claims that ownership rules depend on (for example a team) are resolved live on every request, so a team change or a revoked membership applies to the next call. If the claims cannot be read at that moment, the call fails with 503 (repeatable) and never returns an empty list. A claim hook runs on every token request: look the claim up with `ctx.db`, a SYSTEM identity or a handler with its own `rateLimit`. A system-scope handler called as the user counts against the default limit (600 a minute per tenant and handler) that logins share, and a login over that limit signs a session without the claim.
- Tool results go to the provider of the AI client that calls the server, so treat a token like an export of the data its scopes reach.
- The scopes are the limit of what a token reaches. `queryAllowlist` only adds your own query handlers to the generated tools, so grant only the scopes the client needs.

</details>

<a id="token-rules"></a>

<details>
<summary>Token rules: kinds, sign-in freshness, lifetime</summary>

Besides the screen, `personal-access-tokens:write:create` with `kind: "mcp"` creates a token. An MCP token works only on `/api/mcp`; every other token is refused there with 403 `pat_not_mcp`, and an MCP token on `/api/query` or `/api/write` gets 403 `pat_mcp_only`. Cookie sessions never reach the route. While `mcp-server` is mounted but it or `audit` is switched off for the tenant (toggle or tier), `create` refuses `kind: "mcp"` before the sign-in check with 422 `mcp_not_enabled` ("MCP is not enabled for your account."); `api` tokens are unaffected.

The create form offers MCP only in apps that have it: `kinds` defaults to `["api"]`, and boot fails when `kinds` contains `"mcp"` without a mounted `mcp-server`, or when `mcp-server` is mounted and `kinds` leaves `"mcp"` out.

Creating a token needs a sign-in from the last five minutes. The form asks for no password or code: an older sign-in makes the server answer 422 `fresh_sign_in_required` and the browser opens the normal sign-in, then repeats the creation. A caller of `personal-access-tokens:write:create` outside the browser signs in again first; a token cannot create a token.

An `api` token reads over `/api/query` past every MCP protection (risk filter, PII stripping, the entry in the token access log, the row budget, the 90-day limit). An app that only offers MCP mounts `createPersonalAccessTokensFeature({ scopes, kinds: ["mcp"] })`: the form then has no kind choice, `create` refuses other kinds with 422 `kind_not_allowed`, and existing tokens of another kind stop resolving. With both kinds the first one in `kinds` is preselected, so `kinds: ["mcp", "api"]` preselects `mcp`.

An MCP token lives at most 90 days. The system config key `personal-access-tokens:config:mcp-token-max-days` (`mcpTokenMaxDays`) sets the limit system-wide (one value for all tenants), from 1 to 90 days, default 90; a token created with a longer `expiresInDays` is refused with 422 `mcp_lifetime_too_long`. The limit cannot be raised above 90.

</details>

<a id="protocol"></a>

<details>
<summary>Protocol details</summary>

Stateless JSON-RPC over one POST: no SSE, no sessions, no batches (an array answers `-32600`). The route does not run an OAuth server itself; it can only point clients at one (see "Sign-in discovery for OAuth clients"). `GET /api/mcp` is 405. Methods: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read` (one resource, `kumiko://manifest`, filtered like the tools, no screens). An unknown `protocolVersion` in `initialize` is answered with a supported one; an unknown `MCP-Protocol-Version` header on a later call is 400; a missing header is accepted.

</details>

<a id="sign-in-discovery-for-oauth-clients"></a>

<details>
<summary>Sign-in discovery for OAuth clients</summary>

A client that signs in with OAuth (MCP Authorization spec 2025-11-25) first asks the route who may sign it in. The discovery answers on whatever host the request came in on, and always names the address from `auth.publicOrigin`. Set `oauth` so the app answers:

```ts illustration
createMcpServerFeature({
  oauth: {
    authorizationServers: ["https://auth.example.com"],
    scopesSupported: ["mcp:read"],
    resourceDocumentation: "https://example.com/docs/mcp",
  },
});
```

- `GET /.well-known/oauth-protected-resource/api/mcp` returns the protected resource metadata (RFC 9728): `resource` (the absolute URL of `/api/mcp`), `authorization_servers`, `scopes_supported`, `bearer_methods_supported: ["header"]` and `resource_documentation`. Anyone may read it. The path carries the route path, as RFC 9728 requires for a resource that is not the origin root.
- Every 401 on `/api/mcp` (no token, invalid or expired token) carries `WWW-Authenticate: Bearer resource_metadata="https://<your-app>/.well-known/oauth-protected-resource/api/mcp"`, plus `scope="..."` when `scopesSupported` is set.
- The absolute URLs come from `auth.publicOrigin`. Without it the app refuses to start when `oauth` is set. The option is optional; without it nothing changes.

This only announces the authorization server. The token a client then presents must still be one the route accepts, and `mcp-server` does not issue OAuth tokens. The ready-made way is [`@cosmicdrift/kumiko-oauth-server`](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/packages/oauth-server/README.md): an OAuth 2.1 server inside your app with a consent page, the authorization code flow with PKCE, rotating refresh tokens and revocation. It issues `mcp` tokens. Set `authorizationServers` to the `issuer` you give it, which is your app's own address. It identifies clients by a client ID metadata document and offers no dynamic client registration. To run your own server instead, see the next section. In Claude, a connector is added under claude.ai/customize/connectors with "Add" and then "Add custom connector".

Every tool in `tools/list` also carries a `title` and, for write tools, `destructiveHint: true`; read tools carry `readOnlyHint: true`.

</details>

<a id="tokens-from-your-own-authorization-server"></a>

<details>
<summary>Issue tokens from your own authorization server</summary>

This is the alternative to `@cosmicdrift/kumiko-oauth-server`. An app's own OAuth server (a feature with `r.httpRoute` for the authorization and token endpoints) can issue the access tokens as `mcp` tokens of the token feature. The token endpoint is called anonymously, so the calls run without a user session as the tenant's system user, with no HTTP detour. A route gets this only by naming the handlers it may reach (the runnable pattern is the recipe `samples/recipes/http-route-dispatch`):

```ts illustration
r.httpRoute({
  method: "POST",
  path: "/oauth/token",
  anonymous: true,
  systemDispatch: {
    reason: "Token endpoint issues and rotates MCP tokens for an authorized user",
    allow: [PatSystemApi.issue.qualifiedName, PatSystemApi.rekey.qualifiedName],
  },
  handler: async (c, deps) => {
    const issued = await deps.dispatch.write(
      PatSystemApi.issue,
      { userId, scopes: ["parcels:read"], ttlSeconds: 86_400, label: "Claude" },
      { as: "system", tenantId },
    );
    // refresh: PatSystemApi.rekey { tokenId, userId, ttlSeconds }
    // logout / reuse detected: PatSystemApi.revoke { tokenId, userId }
    // lookups: PatSystemApi.unrevokedIds { userId, tokenIds }, PatSystemApi.findByRawToken { rawToken } (answers { tokenId, userId } or null)
    // before the consent page: PatSystemApi.canIssue { userId } (answers { ok: true } or { ok: false, reason })
    // cleanup: PatSystemApi.deleteEnded { userId, tokenIds } (deletes the revoked and expired ones)
    return c.json(issued);
  },
});
```

- `systemDispatch` is the opt-in. Without it, `{ as: "system" }` throws at call time. With it, only the qualified names in `allow` are reachable, even if another handler is open to every caller. Boot fails on an empty `reason`, an empty `allow` or a name that is no registered handler, and each use is reported through the escape-hatch audit as an identity switch. The type of `deps.dispatch` still offers `as: "system"` on every route; the check is at runtime.
- `issue` and `rekey` check that the user is an active member of the tenant and that the tenant has MCP switched on. `issue` also checks the scope catalog of the app, `mcpTokenMaxDays` and `mcpTokensPerUser` (only active tokens count). `rekey` swaps the secret of the same row: the old one stops working at once and the lifetime starts over, so one connection stays one row in "My tokens", shown with its `label`.
- `rekey`, `revoke`, `unrevokedIds` and `deleteEnded` take the `userId` that owns the tokens; a token of another user behaves like an unknown one (`tokenNotActive`, `{ revoked: false }`, left out of `tokenIds`, not deleted), so a wrong `tokenId` cannot touch a foreign token. Take the `userId` from `findByRawToken` or from your own grant record.
- `unrevokedIds` keeps expired tokens, because `rekey` revives them. `canIssue` applies the member rules of `issue` (MCP on, active member, limit not reached) and writes nothing; `issue` checks again. `findByRawToken` rejects a `rawToken` longer than `PAT_FIND_BY_RAW_TOKEN_MAX_LENGTH`.
- `revoke` ends one MCP token only; an API token with the given id is left alone and the answer is `{ revoked: false }`.
- The handlers are `dispatchOnly` and reachable only by the `system` role: `/api/write`, `/api/query` and agents do not see them. Every call sees only the tokens of the given tenant.
- A token issued this way is a normal `mcp` token: `/api/mcp` only, its own tenant only, revocable in "My tokens" and in the admin list. The event trail is `pat-issued` (issue), `pat-rekeyed` (rekey) and `pat-revoked` (revoke); `pat-rekeyed` and `pat-revoked` both end running SSE connections that opened with the old secret.
- `deps.dispatch.write` and `deps.dispatch.query` exist on every `r.httpRoute`. `{ as: "session" }` runs the call as the signed-in user and works only on a route with `anonymous: false`.

</details>

<a id="security"></a>

<details>
<summary>Security limits: origin, rate limits, timeouts, safe retries</summary>

- Browsers send `Origin`, MCP clients do not: a request without `Origin` passes, one with an `Origin` outside `originAllowlist` is 403. There is no CORS.
- 1 MiB request body, payload depth limit, 120 calls per token and minute (429), a daily row budget per user (all tokens together).
- A call that runs longer than 30 s answers the JSON-RPC error `timeout`. For a write without `Idempotency-Key` the message says the outcome is unknown; send the header to retry safely. The write's own transaction is not aborted by the deadline.
- A call whose result holds more rows than its reservation and the rest of the daily budget is answered with a tool error `budget_exceeded` ("result exceeds the daily row budget") instead of the data.
- A result over 1 MiB is `result_too_large`; ask for a smaller page (`limit` at most 200).
- Writes use `requestId = mcp:<tokenId>:<Idempotency-Key>:<hash of tool and arguments>`, a fresh id when the header is missing; the JSON-RPC id is never used. Always send an `Idempotency-Key` with a write: a timed-out write keeps running, and only the key makes a retry safe (a retry with the same key and the same arguments never adds a second event). Use a new key for every new write: a key reused with other arguments runs as a new call.
- Every call and every refusal is written to the access log.

</details>

<a id="reading-changes"></a>

<details>
<summary>Reading changes since a point in time</summary>

The framework ships no event feed. Every `list_<entity>` tool takes `changedSince` (ISO timestamp with a UTC offset) and returns the rows created or changed at or after it, oldest change first. Page with `cursor` and the returned `nextCursor` until it is null; no change is skipped between pages.

For the next incremental read, start a few minutes before the newest change time you saw and drop the rows you already have by `id`: a write that was still in flight carries an earlier change time than rows you have already read.

</details>

<a id="tool-names-are-a-contract"></a>

<details>
<summary>Tool names are checked so that renames do not break clients</summary>

Names are computed from the full catalog before anything is hidden, and two handlers that map to the same name fail the boot. `kumiko/mcp-tools.json` lists name, handler and required fields of every tool; `kumiko agent lint --write` rewrites it and `kumiko check` is red when a committed name disappears, points to another handler or gains a required field. Commit the file with the change that renames a tool.

</details>

<a id="operations"></a>

<details>
<summary>Switching it off per tenant, and metrics</summary>

- Switch it off per tenant by leaving `mcp-server` out of the tier: the route answers 403 `feature_disabled`.
- Metrics: see [MCP metrics](../reference/mcp-metrics.md).

</details>
