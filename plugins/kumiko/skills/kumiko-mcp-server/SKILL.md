---
name: kumiko-mcp-server
description: Turn a Kumiko app into an MCP server and connect it to Claude. Use when the user wants Claude, Claude Code or n8n to read or call the data and handlers of their Kumiko app, asks for an MCP connector, a personal access token (kmcp_), or mentions the mcp-server feature.
---

Kumiko apps from version 0.429.0 can answer MCP at `POST /api/mcp`. The app's low-risk query handlers become tools, limited by token scopes and the token owner's roles. Check the installed framework version first; older apps need `bun kumiko-upgrade --apply` (see the `upgrade-kumiko` skill).

The full guide is in the framework repository: https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/mcp-server.md. Read it for details such as write tools, token rules and error codes.

## 1. Switch it on

`mcp-server` needs `personal-access-tokens`, `agent-tools` and `audit` next to it. Look up the exact factories with `node_modules/@cosmicdrift/kumiko-framework/agents/features-index.md`. Mount them in `APP_FEATURES`:

```ts
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";

features: [
  createPersonalAccessTokensFeature({
    scopes: { tasks: { label: "Tasks", read: ["tasks:query:*"] } },
    kinds: ["mcp"],
  }),
  createAgentToolsFeature(),
  createAuditFeature(),
  createMcpServerFeature(),
]
```

A scope names the handlers a token may reach; replace `tasks` with the app's feature. If `personal-access-tokens` is already mounted, add `"mcp"` to its existing `kinds` (for example `["mcp", "api"]`) instead of replacing them: `kinds: ["mcp"]` alone stops every existing `api` token from working. Add a nav entry for the screen `personal-access-tokens:screen:api-tokens` from one of the app's own features, because it has no menu entry by itself. Mounting bundled features adds tables: run `bun run schema:generate add-mcp` and `bun run schema:apply`. If the app has tiers, add `mcp-server` and `audit` to the tiers that may use MCP; otherwise calls end in 403 `feature_disabled`.

## 2. Create a token

The user opens "My tokens" in the running app, creates a token of the kind "AI tools such as Claude or n8n (MCP)", picks the scopes and copies it. It starts with `kmcp_`, is shown once and lasts at most 90 days. Tell the user to keep it out of the repository and chat history. A token sees what its owner may see, so use an account with only the rights the client needs.

## 3. Connect Claude

- Claude Code: `claude mcp add --transport http <app-name> https://<your-app>/api/mcp --header "Authorization: Bearer <token>"`
- Claude on the web and desktop: Settings, Connectors, add a custom connector with the URL `https://<your-app>/api/mcp`. Send the token as the request header `Authorization: Bearer <token>` (choose "API key", or "No sign-in" plus "Request headers", depending on the dialog). Claude on the web needs a public address; `localhost` does not work there.

Never write the token into a file you create. Ask the user to paste it into the Claude dialog or the command themselves.

## 4. Check

Ask a question the scope covers. If the client lists no tools, test the server directly:

```bash
curl -s https://<your-app>/api/mcp -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

403 `pat_not_mcp` means the token is not of kind `mcp`. 403 `feature_disabled` means `mcp-server` or `audit` is off for the tenant. An empty list means no low-risk query is covered by both the scopes and the owner's roles.
