import { EXT_CREDENTIAL_REVOKER } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  expandScopes,
  patScopesFromFeature,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { acknowledgedSystemDb } from "@cosmicdrift/kumiko-bundled-features/shared/acknowledged-system-db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { pruneEndedRefreshTokens, pruneExpiredCodes } from "./code-cleanup.ts";
import {
  connectionEndedSchema,
  connectionGrantedSchema,
  createConnectionCredentialRevoker,
  createEndConnectionHandler,
  createRecordConnectionGrantHandler,
} from "./connection-events.ts";
import {
  CONNECTION_ENDED_EVENT_SHORT,
  CONNECTION_GRANTED_EVENT_SHORT,
  CONSENT_SCREEN_ID,
  OAUTH_FEATURE,
  OAUTH_PATHS,
  OAUTH_REFRESH_TOKEN_ENTITY,
  OauthHandlers,
  OFFLINE_ACCESS_SCOPE,
} from "./constants.ts";
import { createDisconnectMineHandler, createMyConnectionsQuery } from "./handlers/connections.ts";
import { createConsentDenyHandler, createConsentGrantHandler } from "./handlers/consent.write.ts";
import { createConsentContextQuery } from "./handlers/consent-context.query.ts";
import {
  createDisconnectHandler,
  createRevokeHandler,
  createTokenHandler,
} from "./handlers/token.write.ts";
import { type OauthServerOptions, resolveOauthOptions } from "./options.ts";
import { authorizeRoute, metadataRoute, revokeRoute, tokenRoute } from "./routes.ts";
import { oauthCodeTable, oauthRefreshTokenTable } from "./schema.ts";

const ENDPOINT_RATE_LIMIT = { per: "ip+handler", limit: 120, windowSeconds: 60 } as const;
const CLEANUP_REASON =
  "expired authorization codes and ended refresh records of every tenant are dropped in one sweep; they carry no request context";

// The consent screen is the only surface this feature owns; screen titles are required keys.
const OAUTH_I18N = {
  "screen:consent.title": { en: "Connect an app", de: "App verbinden" },
} as const;

export function createOauthServerFeature(input: OauthServerOptions) {
  const options = resolveOauthOptions(input);
  const grantRateLimit = {
    per: "ip+handler",
    limit: options.grantRateLimitPerMinute,
    windowSeconds: 60,
  } as const;
  return defineFeature(OAUTH_FEATURE, (r) => {
    r.describe(
      "OAuth 2.1 authorization server for MCP clients: RFC 8414 metadata, client ID metadata documents, authorization code with PKCE S256, refresh rotation with reuse detection and RFC 7009 revocation. Access tokens are personal access tokens of kind mcp.",
    );
    r.systemScope();
    r.requires({ features: ["auth-foundation"] });
    r.defineEvent(CONNECTION_GRANTED_EVENT_SHORT, connectionGrantedSchema, { piiFields: "none" });
    r.defineEvent(CONNECTION_ENDED_EVENT_SHORT, connectionEndedSchema, { piiFields: "none" });
    r.applyExtension({
      name: EXT_CREDENTIAL_REVOKER,
      entity: OAUTH_REFRESH_TOKEN_ENTITY,
      ...createConnectionCredentialRevoker(options.mcpTokens),
    });
    r.translations({ keys: OAUTH_I18N });
    r.bootCheck(({ features }) => {
      const catalog = features.map(patScopesFromFeature).find((scopes) => scopes !== undefined);
      if (catalog === undefined) return;
      const unknown = options.scopesSupported.filter(
        (scope) => scope !== OFFLINE_ACCESS_SCOPE && expandScopes(catalog, [scope]).length === 0,
      );
      if (unknown.length > 0) {
        throw new Error(
          `oauth-server: scopes ${unknown.join(", ")} are not in the scope catalog of the personal-access-tokens feature, so every grant of them would be refused`,
        );
      }
    });
    r.job({
      name: "prune-expired-codes",
      trigger: { maintenance: true },
      concurrency: "skip",
      handler: async (_payload, ctx) => {
        const db = acknowledgedSystemDb(ctx, OAUTH_FEATURE, CLEANUP_REASON);
        await pruneExpiredCodes(db, ctx.tz.now());
        await pruneEndedRefreshTokens(
          db,
          options.mcpTokens,
          ctx.dispatch,
          ctx.tz.now(),
          options.refreshIdleDays,
        );
      },
    });
    r.storeTable(oauthCodeTable, { reason: "read_side.oauth_codes_direct_write" });
    r.storeTable(oauthRefreshTokenTable, { reason: "read_side.oauth_refresh_tokens_direct_write" });

    r.screen({
      id: CONSENT_SCREEN_ID,
      type: "custom",
      native: "web-only",
      renderer: { react: { __component: CONSENT_SCREEN_ID } },
      description:
        "Asks the signed-in user whether a client may connect to their account: names the client, the account and the redirect host, lists what the client may and may not do, and offers Connect and Cancel. Opened by the authorize route with the request in the search params.",
      access: {
        openToAll: {
          reason:
            "every signed-in user decides about connections to their own account; the handlers bind the grant to the session user and tenant",
        },
      },
      dormant: true,
    });

    r.queryHandler(createConsentContextQuery(options));
    r.writeHandler(createConsentGrantHandler(options));
    r.writeHandler(createRecordConnectionGrantHandler());
    r.writeHandler(createEndConnectionHandler());
    r.writeHandler(createConsentDenyHandler(options));
    r.writeHandler(createTokenHandler(options));
    r.writeHandler(createRevokeHandler(options));
    r.writeHandler(createDisconnectHandler(options));
    r.writeHandler(createDisconnectMineHandler(options));
    r.queryHandler(createMyConnectionsQuery(options));

    r.httpRoute({
      method: "GET",
      path: OAUTH_PATHS.metadata,
      anonymous: true,
      rateLimit: ENDPOINT_RATE_LIMIT,
      handler: metadataRoute(options),
    });
    r.httpRoute({
      method: "GET",
      path: OAUTH_PATHS.authorize,
      anonymous: true,
      rateLimit: ENDPOINT_RATE_LIMIT,
      handler: authorizeRoute(options),
    });
    r.httpRoute({
      method: "POST",
      path: OAUTH_PATHS.token,
      anonymous: true,
      rateLimit: grantRateLimit,
      systemDispatch: {
        reason: "oauth_token_endpoint_grant_names_user_and_tenant",
        allow: [OauthHandlers.token],
      },
      handler: tokenRoute(),
    });
    r.httpRoute({
      method: "POST",
      path: OAUTH_PATHS.revoke,
      anonymous: true,
      rateLimit: grantRateLimit,
      systemDispatch: {
        reason: "oauth_revoke_endpoint_token_names_connection",
        allow: [OauthHandlers.revoke],
      },
      handler: revokeRoute(),
    });
  });
}
