# MCP sign-in with OAuth

Claude and Claude Code connect to your app by sending the user to your sign-in page. Nobody
creates or pastes a token. Other MCP clients need one more option, see [Going live](#going-live).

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

## Wiring

`mcpSignInFeatures` in [`src/feature.ts`](src/feature.ts) is the list of features to copy.
Replace `ordersFeature`, the scope catalog and the scope name with your own:

```ts illustration
const READ_ORDERS = "orders:read";

type McpSignInOptions = Pick<OauthServerOptions, "issuer" | "clientResolver">;

// config, user, tenant and auth-email-password are missing on purpose: run{Dev,Prod}App adds them
// when the app sets `auth`.
export function mcpSignInFeatures({ issuer, clientResolver }: McpSignInOptions) {
  return [
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({
      scopes: { orders: { label: "Orders", read: ["orders:query:order:*"] } },
      kinds: ["mcp"],
    }),
    createAgentToolsFeature(),
    createAuditFeature(),
    // `oauth` is how a client that got a 401 from /api/mcp finds the sign-in.
    createMcpServerFeature({
      oauth: { authorizationServers: [issuer], scopesSupported: [READ_ORDERS] },
    }),
    ordersFeature,
    createOauthServerFeature({
      issuer,
      scopes: [READ_ORDERS],
      mcpTokens: createPatMcpTokenPort(),
      ...(clientResolver && { clientResolver }),
    }),
  ];
}
```

| Feature                  | Why it is there                                                                  |
| ------------------------ | -------------------------------------------------------------------------------- |
| `auth-foundation`        | Checks the access token on each request                                          |
| `personal-access-tokens` | The access token is one of its `mcp` tokens; `scopes` says what a token may read |
| `agent-tools`, `audit`   | Required by `mcp-server`: the tool catalog and the access log                    |
| `mcp-server`             | Answers MCP at `/api/mcp` and announces where to sign in                         |
| your feature             | Its list and detail queries become the tools                                     |
| `oauth`                  | The sign-in: authorize, consent, token and revocation                            |

## Going live

Install the sign-in package and keep every `@cosmicdrift/*` package on the same version. It is
part of the regular version from 0.431.0; until that is out, use the preview (`@next`):

```bash
bun add @cosmicdrift/kumiko-oauth-server@next
```

Pass the features to `runProdApp` together with `auth`, then add:

- **A public https address.** Use the bare origin (`https://app.example.com`, no path, no
  trailing slash) as `issuer` and as `auth.publicOrigin`.
- **The consent page.** Mount `oauthServerClient()` from `@cosmicdrift/kumiko-oauth-server/web`
  as a client feature after `emailPasswordClient()`. This recipe is server only.
- **Clients other than Claude.** By default only the redirect addresses of Claude and Claude Code
  are accepted. For another client pass
  `allowedRedirectUris: [...CLAUDE_REDIRECT_URIS, "https://<client>/callback"]` to
  `createOauthServerFeature`; the list replaces the default.
- **Redis**, and a migration for the new tables.
- **Encryption for personal fields.** Set `kmsMode: "required"` so they are not stored in
  plain text.
- **Data export and deletion.** If your app has `user-data-rights` and `tenant-lifecycle`, also
  mount `oauthUserDataFeature`.

## Connect Claude

Add a custom connector with the URL `https://<your-app>/api/mcp` and no token. Claude sends you
to your app, where you sign in and approve the connection. Claude Code does the same after
`claude mcp add --transport http my-app https://<your-app>/api/mcp` and `/mcp`.

Claude then sees the tools its scopes allow and the rows you may read, without personal fields.
Everything it reads goes to the provider of the AI client.

More: [Your app as an MCP server](../../../docs/guides/mcp-server.md) and the
[`oauth-server` README](../../../packages/oauth-server/README.md).
