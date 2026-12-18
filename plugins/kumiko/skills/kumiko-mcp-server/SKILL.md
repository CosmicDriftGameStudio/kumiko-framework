---
name: kumiko-mcp-server
description: Turn a Kumiko app into an MCP server and connect it to Claude. Use when the user wants Claude, Claude Code or n8n to read or call the data and handlers of their Kumiko app, asks for an MCP connector, a personal access token (kmcp_), or mentions the mcp-server feature.
---

Kumiko apps from version 0.429.0 can answer MCP at `POST /api/mcp`. Only the generated entity tools (get, list, search, find-by) are exposed automatically, limited by token scopes and the token owner's roles. Own query handlers and proposal writes need an allowlist. Check the installed framework version first; older apps need the `upgrade-kumiko` skill.

`createMcpServerFeature` options:
- `queryAllowlist: [qn, ...]`: own query handlers to expose as tools. Not listed means never a tool. An approved handler must not return personal data under its own field names: PII stripping only knows entity field names.
- `writeAllowlist: [qn, ...]`: write handlers to expose; only `effect: "proposal"` ones ever are.
- `generatedTools` (default true): `false` leaves only the allowlisted handlers.
- `originAllowlist`: browser origins allowed to call the route (requests without `Origin` pass).
- `oauth`: discovery metadata for OAuth clients; needs `auth.publicOrigin`.

An own handler becomes a tool only with an allowlist entry and a `description` (`kumiko agent lint` lists missing ones); own queries must also be `risk: "low"`. If even the generated tools are missing, check the token scopes, the owner's roles and `generatedTools`. Details: `agents/features.md` in the framework package (`node_modules/@cosmicdrift/kumiko-framework/`); do not guess options.

## 1. Switch it on

Mount `personal-access-tokens`, `agent-tools`, `audit` and `mcp-server` in `APP_FEATURES` (`mcp-server` needs the other three). `personal-access-tokens` takes `scopes`, which name the handlers a token may reach, for example `{ tasks: { label: "Tasks", read: ["tasks:query:*"] } }`, and `kinds`. Then add a nav entry for the screen `personal-access-tokens:screen:api-tokens` from one of the app's own features, run `bun run schema:generate add-mcp` and `bun run schema:apply`.

Two traps:
- If `personal-access-tokens` is already mounted, add `"mcp"` to its existing `kinds` (for example `["mcp", "api"]`). Setting `kinds: ["mcp"]` alone stops every existing `api` token.
- If the app has tiers, add `mcp-server` and `audit` to the tiers that may use MCP; otherwise calls end in 403 `feature_disabled`.

## 2. Create a token

The user opens "My tokens" in the running app, creates a token of the kind "AI tools such as Claude or n8n (MCP)", picks the scopes and copies it (`kmcp_...`, shown once, 90 days at most). A token sees what its owner may see, so use an account with only the rights the client needs. Never ask the user to paste the token into the chat, and never write it into a file.

## 3. Connect Claude

- Claude Code: the user runs `claude mcp add --transport http <app-name> https://<your-app>/api/mcp --header "Authorization: Bearer $KUMIKO_MCP_TOKEN"` with the variable set in their own shell. Do not use `--scope project`: the header would land in the checked-in `.mcp.json`.
- Claude on the web and desktop: Settings, Connectors, add a custom connector with the URL `https://<your-app>/api/mcp`. The dialog differs between accounts: take "API key", or "No sign-in" plus "Request headers", and send the token as `Authorization: Bearer <token>`. The app needs a public address; `localhost` does not work there.

## 4. Check

Ask a question the scope covers. If the client lists no tools, the user tests the server themselves, with `KUMIKO_MCP_TOKEN` set in their shell:

```bash
curl -s https://<your-app>/api/mcp -H "Authorization: Bearer $KUMIKO_MCP_TOKEN" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

403 `pat_not_mcp`: the token is not of kind `mcp`. 403 `feature_disabled`: `mcp-server` or `audit` is off for the tenant. 403 `origin_not_allowed`: browser origin missing in `originAllowlist`. Tool errors: `unknown_tool`, `timeout` (30 s), `result_too_large` (1 MiB), `budget_exceeded`. Empty list: no exposable query is covered by both the scopes and the owner's roles, or the handler is not in `queryAllowlist`.
