# @cosmicdrift/kumiko-oauth-server

Lets MCP clients such as Claude sign a user in to your Kumiko app.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/mcp-server.md).

OAuth 2.1 authorization server for MCP clients such as Claude. It serves RFC 8414 metadata, resolves clients through client ID metadata documents (no dynamic registration), runs the authorization code flow with PKCE S256, rotates refresh tokens with reuse detection and implements RFC 7009 revocation.

## Install

```bash
bun add @cosmicdrift/kumiko-oauth-server
```

## Exports

- `.`: `createOauthServerFeature`, `oauthUserDataFeature`, `OAUTH_PATHS`, `OauthHandlers` (incl. `disconnect`, `disconnectMine`), `OauthQueries`, `McpTokenPort`, `createPatMcpTokenPort`, `resolveClientMetadata`.

## Usage

The access token is a personal access token of kind `mcp`. `createPatMcpTokenPort()` issues, rotates and revokes it through the system API of `personal-access-tokens`, as the tenant's system user inside the grant's transaction. The app mounts `personal-access-tokens` with `kinds` containing `"mcp"`, plus `mcp-server`. For a client to find the sign-in, also set `createMcpServerFeature({ oauth: { authorizationServers: [issuer] } })` and `auth.publicOrigin`. The runnable wiring is the recipe [`mcp-sign-in`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/mcp-sign-in). `tenantId` and `userId` come only from the stored code or refresh record, never from a request field.

```ts
import {
  CLAUDE_REDIRECT_URIS,
  createOauthServerFeature,
  createPatMcpTokenPort,
} from "@cosmicdrift/kumiko-oauth-server";

export const oauth = createOauthServerFeature({
  issuer: "https://app.example.com",
  mcpTokens: createPatMcpTokenPort(),
  refreshIdleDays: 30, // unused this long: invalid_grant, the token is revoked
  connectionMaxDays: 365, // hard limit from the first sign-in
  scopes: ["tokens:read"], // needs a `tokens` area in the scope catalog of personal-access-tokens, checked at boot
  defaultScopes: ["tokens:read"], // granted when the client names no scope (default: all of scopes)
  allowedRedirectUris: [...CLAUDE_REDIRECT_URIS], // the default; add the callback of any other client
  clientLabels: { "https://claude.ai/oauth/client.json": "Claude" }, // token label per known client_id, any other client gets its host
  codeTtlSeconds: 60, // 1 to 600
  grantRateLimitPerMinute: 600, // per IP, on /oauth/token and /oauth/revoke
});
```

A scope has the form `<area>:read` or `<area>:write`, where `<area>` is a key of the `scopes` option of `personal-access-tokens`; `offline_access` is offered on top.

- The app must also mount `auth-foundation`, otherwise it does not boot.
- Mount `oauthUserDataFeature` (`oauth-user-data`, needs `user-data-rights` and `tenant-lifecycle`), otherwise the data export and the deletion of an account or tenant leave the OAuth rows out.
- `issuer` must be exactly the origin of the app (no path, query or trailing slash), `https` except on loopback.
- `resource` (default `${issuer}/api/mcp`) is the only target address (RFC 8707) tokens are issued for. A request naming another one gets `invalid_target`, a request naming none is accepted.
- `grantRateLimitPerMinute` (default 600) is high because hosted clients refresh for all their users from a few shared addresses.

### Connections that are not possible

Before the decision the consent page asks the token feature whether the member can get a connection in this workspace: MCP switched off, the connection limit reached, or no membership. It says so in one sentence and `consent-grant` issues no code. The token exchange checks again.

A custom `McpTokenPort` needs `canIssue` and `revokeAllForUser(registry, runner, userId)` (every token of the user, for password and MFA changes), and its `deleteEnded` takes `(dispatch, { tenantId, userId, tokenIds })`.

### Password and MFA changes

A password or MFA change spends open authorization codes and ends the user's connections, including a consent or code exchange that is running at that moment (needs Redis, like the login flows).

`/oauth/authorize` redirects to `consentPath` (default `/consent`), where the app shows a consent page behind its login. The package ships that page as a custom screen: mount `oauthServerClient({ texts, translations })` from `@cosmicdrift/kumiko-oauth-server/web` as a client feature after `emailPasswordClient()`, so the page opens in the sign-in card without the app's navigation; `texts` (heading, loopbackHeading, may, mayNot, scopes, notes, notice, disconnect) take translation keys or plain text, the package defaults are neutral and come in de, en, es, fr and it. Keys must be in `translations` of this or another client feature: the page shows before the app schema loads, so server-side `r.translations` are not there yet. A user with several tenants can switch on the page, the connection goes to the tenant shown there. The page reads `oauth:query:consent-context` and calls `oauth:write:consent-grant` or `oauth:write:consent-deny`, then follows the returned `redirectTo`.

## Security behaviour

- A refresh that got lost or ran twice in parallel may be repeated with the old refresh token for 60 seconds, as long as the successor token is unused. Any other reuse ends the connection.
- A grant needs a sign-in from the last five minutes (`freshSignInFailure`); the app's client answers `fresh_sign_in_required` with its re-sign-in and repeats the call with the same parameters. Token sessions never grant. Apps use `freshSignInFailure` and `refuseTokenSession` from `@cosmicdrift/kumiko-bundled-features/shared/fresh-sign-in` and `/shared/refuse-token-session` in their own handlers around connections.
- The consent page shows the host of the `client_id` as the verified sender; the name from the client's document is only an addition. Each requested scope is listed with the text from `ConsentTexts.scopes`. `offline_access` alone is `invalid_scope`; a refresh token is issued only with `offline_access`.
- An authorization code is marked used (`usedAt`, `patId`), not deleted. A second use ends the connection the first one opened and answers `invalid_grant`; of two parallel exchanges the database lets one claim the code, the other ends the connection of the first. The job `prune-expired-codes` removes codes a day after their expiry.
- A rotated access token lives at most as long as the connection has left, and `expires_in` says so.
- The client's metadata document is fetched over the one public address that was checked. Outwardly a failure is `client_metadata_unavailable` (except `not_https`), the reason is only in the server log. The consent-context query has the same rate limit as grant and deny.
- Metadata announces `revocation_endpoint_auth_methods_supported: ["none"]` and `authorization_response_iss_parameter_supported: true`; every redirect carries `iss`.

## Disconnecting

`OauthHandlers.disconnect` (`oauth:write:disconnect`) is a `dispatchOnly` system handler with payload `{ patId, userId }`; the tenant comes from the dispatching system user. The app's own "connected apps" page checks who may disconnect, then dispatches it: the token is revoked and every refresh record of the connection is deleted at once.

## License

MIT, see [LICENSE](./LICENSE).
