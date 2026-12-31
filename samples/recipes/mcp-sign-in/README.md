# MCP server authentication with OAuth example

<!-- show: src/feature.ts#sign-in -->
Claude and Claude Code connect to your app by sending the user to your sign-in page. Nobody
creates or pastes a token. Other MCP clients need one more option, see [Going live](#going-live).

<a id="wiring"></a>

## Add it to your app

These steps expose the tasks of the quickstart app. MCP is
the protocol AI clients use to call your app.

1. Install the sign-in package, on the same version as your other `@cosmicdrift/*` packages
   (newer than 0.431.0), and add this file:

```bash
bun add @cosmicdrift/kumiko-oauth-server
```

```ts illustration title="src/mcp-sign-in.ts"
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createOauthServerFeature, createPatMcpTokenPort } from "@cosmicdrift/kumiko-oauth-server";

const url = "https://app.example.com"; // your public address, no trailing slash
const tasks = { label: "Tasks", read: ["tasks:query:task:*"] };
const scopes = ["tasks:read"];

export const mcpSignIn = [
  createPersonalAccessTokensFeature({ scopes: { tasks }, kinds: ["mcp"] }),
  createAgentToolsFeature(),
  createMcpServerFeature({ oauth: { authorizationServers: [url], scopesSupported: scopes } }),
  createOauthServerFeature({ issuer: url, scopes, mcpTokens: createPatMcpTokenPort() }),
];
```

2. In `src/run-config.ts`, import `mcpSignIn` from `./mcp-sign-in` and add `...mcpSignIn,` to
   `APP_FEATURES`. A new app already has the other two features this needs, `auth-foundation` and
   `audit`.
3. Add the consent page, where the user approves the connection, and tell the server its address:

```ts illustration
// src/client.tsx
import { oauthServerClient } from "@cosmicdrift/kumiko-oauth-server/web";
// in clientFeatures, after emailPasswordClient():
oauthServerClient(),

// bin/main.ts and bin/server.ts, inside `auth`:
publicOrigin: "https://app.example.com",
```

## Try it with Claude

Deploy the app first; [Going live](#going-live) lists what the server needs. Then add a custom
connector with the URL `https://<your-app>/api/mcp` and no token. Claude sends you to your app,
where you sign in and approve the connection. Claude Code does the same after
`claude mcp add --transport http my-app https://<your-app>/api/mcp` and `/mcp`.

Claude then sees the tools its scopes allow and the rows you may read, without personal fields.
Everything it reads goes to the provider of the AI client.

## What it shows

An app with one entity that Claude reads after the user signed in with OAuth: which features to
mount, and what the client can and cannot see.

- **Sign-in.** A call without a token gets a 401 that points to the sign-in. The client sends
  the user to your consent page and exchanges the code it gets back (PKCE) for an access token.
- **Reading.** With that token the client calls tools such as `list_order` on `/api/mcp`.
- **Workspaces.** A connection reads only the orders of the tenant it was approved in.
- **Personal data.** `customerPhone` is a personal field. The app returns it, the MCP server
  does not.
- **Revocation.** When the client revokes its token, the access token and the refresh token
  stop working.

The integration test proves each of these over HTTP. Only the client's metadata document is
replaced, because a test has no public client to fetch it from.

## What each feature is for

The recipe mounts these, with an orders feature of its own in place of your tasks.

| Feature                  | Why it is there                                                                  |
| ------------------------ | -------------------------------------------------------------------------------- |
| `auth-foundation`        | Checks the access token on each request                                          |
| `personal-access-tokens` | The access token is one of its `mcp` tokens; `scopes` says what a token may read |
| `agent-tools`, `audit`   | Required by `mcp-server`: the tool catalog and the access log                    |
| `mcp-server`             | Answers MCP at `/api/mcp` and announces where to sign in                         |
| your feature             | Its list and detail queries become the tools                                     |
| `oauth`                  | The sign-in: authorize, consent, token and revocation                            |

## Going live

Besides the three steps above, the server needs:

- **A public https address**, the bare origin (no path, no trailing slash).
- **Clients other than Claude.** By default only the redirect addresses of Claude and Claude Code
  are accepted. For another client pass
  `allowedRedirectUris: [...CLAUDE_REDIRECT_URIS, "https://<client>/callback"]` to
  `createOauthServerFeature`; the list replaces the default.
- **Redis**, and a migration for the new tables.
- **Encryption for personal fields.** Set `kmsMode: "required"` so they are not stored in
  plain text.
- **Data export and deletion.** If your app has `user-data-rights` and `tenant-lifecycle`, also
  mount `oauthUserDataFeature`.

More: [Your app as an MCP server](../../../docs/guides/mcp-server.md) and the
[`oauth-server` README](../../../packages/oauth-server/README.md).
