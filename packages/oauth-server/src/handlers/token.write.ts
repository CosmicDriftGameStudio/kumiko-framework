import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { FOREIGN_RESOURCE_DESCRIPTION, isForeignResource } from "../authorize-request.ts";
import type { ResolvedOauthOptions } from "../options.ts";
import {
  disconnectConnection,
  exchangeAuthorizationCode,
  revokeToken,
  rotateRefreshToken,
  type TokenOutcome,
} from "../token-flow.ts";

const field = z.string().max(2048).optional();

const tokenSchema = z.object({
  grantType: field,
  code: field,
  codeVerifier: z.string().max(256).optional(),
  clientId: field,
  redirectUri: field,
  refreshToken: field,
  resource: field,
});

export const MAX_REVOCABLE_TOKEN_LENGTH = 2048;

const revokeSchema = z.object({ token: z.string().max(MAX_REVOCABLE_TOKEN_LENGTH) });
const disconnectSchema = z.object({
  patId: z.uuid(),
  userId: z.string().min(1).max(36),
});

const invalidRequest = (description: string): TokenOutcome => ({
  ok: false,
  error: "invalid_request",
  description,
});

// A refused grant is a success result on purpose: a failure result would roll the transaction back
// and undo the code consumption and the chain revocation after reuse.
export function createTokenHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "token",
    schema: tokenSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    systemScope: true,
    agent: { expose: false },
    description:
      "OAuth token endpoint: exchanges an authorization code with its PKCE verifier, or rotates a refresh token, for a short-lived MCP access token and a new refresh token.",
    handler: async (event, ctx) => {
      const p = event.payload;
      const outcome = await (async (): Promise<TokenOutcome> => {
        if (p.clientId === undefined || p.clientId === "") {
          return { ok: false, error: "invalid_client", description: "client_id is required" };
        }
        // Checked before the grant is touched, so a refused request consumes neither code nor token.
        if (isForeignResource(p.resource, options.resource)) {
          return { ok: false, error: "invalid_target", description: FOREIGN_RESOURCE_DESCRIPTION };
        }
        if (p.grantType === "authorization_code") {
          if (!p.code || !p.codeVerifier) {
            return invalidRequest("code and code_verifier are required");
          }
          return exchangeAuthorizationCode(ctx, options, {
            code: p.code,
            codeVerifier: p.codeVerifier,
            clientId: p.clientId,
            ...(p.redirectUri !== undefined && { redirectUri: p.redirectUri }),
          });
        }
        if (p.grantType === "refresh_token") {
          if (!p.refreshToken) return invalidRequest("refresh_token is required");
          return rotateRefreshToken(ctx, options, {
            refreshToken: p.refreshToken,
            clientId: p.clientId,
          });
        }
        return {
          ok: false,
          error: "unsupported_grant_type",
          description: "grant_type must be authorization_code or refresh_token",
        };
      })();
      return { isSuccess: true, data: outcome };
    },
  });
}

export function createRevokeHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "revoke",
    schema: revokeSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    systemScope: true,
    agent: { expose: false },
    description:
      "OAuth revocation endpoint (RFC 7009): revokes a refresh token with its whole grant, or an access token with the grant it belongs to. Unknown tokens are accepted silently.",
    handler: async (event, ctx) => {
      await revokeToken(ctx, options, event.payload.token, event.user.tenantId);
      return { isSuccess: true, data: { revoked: true } };
    },
  });
}

export function createDisconnectHandler(options: ResolvedOauthOptions) {
  return defineWriteHandler({
    name: "disconnect",
    schema: disconnectSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    systemScope: true,
    agent: { expose: false },
    description:
      "Ends one OAuth connection of the caller's tenant: revokes its access token and deletes every refresh record of it at once. Called by the app's own connected-apps page after it checked who may disconnect.",
    handler: async (event, ctx) => {
      const removedRefreshTokens = await disconnectConnection(ctx, options, {
        tenantId: event.user.tenantId,
        userId: event.payload.userId,
        tokenId: event.payload.patId,
      });
      return { isSuccess: true, data: { disconnected: true, removedRefreshTokens } };
    },
  });
}
