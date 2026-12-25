import {
  PAT_FIND_BY_RAW_TOKEN_MAX_LENGTH,
  PatErrors,
  PatSystemApi,
  type PatSystemCanIssueRefusal,
  revokeAllPatTokensForUser,
} from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { FeatureDisabledError, InternalError } from "@cosmicdrift/kumiko-framework/errors";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ConnectionRefusal } from "./constants.ts";
import type { McpTokenPort } from "./token-port.ts";

const log = createFallbackLogger("oauth-server");

// Below this status the token feature refused the request on its merits; from here up it failed.
const SERVER_ERROR_STATUS = 500;

// Reasons of the token feature that mean the token or its member is gone; every other refusal
// (MCP off, token cap, lifetime) is temporary and must not end the connection.
const REVOKING_REFUSALS: ReadonlySet<unknown> = new Set([
  PatErrors.tokenNotActive,
  PatErrors.notAMember,
]);

const CONNECTION_REFUSALS: Readonly<Record<PatSystemCanIssueRefusal, ConnectionRefusal>> = {
  [PatErrors.kindNotAllowed]: "mcp_off",
  [PatErrors.mcpNotEnabled]: "mcp_off",
  [PatErrors.notAMember]: "not_a_member",
  [PatErrors.mcpTokenLimitReached]: "connection_limit",
};

function isRevokingRefusal(error: { readonly details?: unknown }): boolean {
  return REVOKING_REFUSALS.has(propertyOf(error.details, "reason"));
}

// Runs every call as the tenant's system user through the handler's own dispatcher, so the token
// operations share the transaction of the OAuth grant that triggers them.
export function createPatMcpTokenPort(): McpTokenPort {
  return {
    canIssue: async (ctx, { tenantId, userId }) => {
      try {
        const result = await ctx.dispatch.queryAs(
          createSystemUser(tenantId),
          PatSystemApi.canIssue,
          { userId },
        );
        return result.ok ? null : CONNECTION_REFUSALS[result.reason];
      } catch (error) {
        if (error instanceof FeatureDisabledError) return "mcp_off";
        throw error;
      }
    },
    issue: async (ctx, grant) => {
      const result = await ctx.dispatch.writeAs(
        createSystemUser(grant.tenantId),
        PatSystemApi.issue,
        {
          userId: grant.userId,
          scopes: [...grant.scopes],
          ttlSeconds: grant.ttlSeconds,
          label: grant.label,
        },
      );
      if (!result.isSuccess) {
        if (result.error.httpStatus >= SERVER_ERROR_STATUS) {
          throw new InternalError({
            message: `token issue failed: ${result.error.code} ${result.error.message}`,
          });
        }
        log.warn("token issue refused", {
          code: result.error.code,
          reason: propertyOf(result.error.details, "reason"),
        });
        return null;
      }
      return {
        tokenId: result.data.tokenId,
        rawToken: result.data.rawToken,
        expiresAt: Temporal.Instant.from(result.data.expiresAt),
      };
    },
    rekey: async (ctx, ref, ttlSeconds) => {
      const result = await ctx.dispatch.writeAs(
        createSystemUser(ref.tenantId),
        PatSystemApi.rekey,
        {
          tokenId: ref.tokenId,
          userId: ref.userId,
          ttlSeconds,
        },
      );
      if (!result.isSuccess) {
        if (isRevokingRefusal(result.error)) return null;
        throw new InternalError({
          message: `token re-key failed: ${result.error.code} ${result.error.message}`,
        });
      }
      return {
        rawToken: result.data.rawToken,
        expiresAt: Temporal.Instant.from(result.data.expiresAt),
      };
    },
    revoke: async (ctx, ref) => {
      const result = await ctx.dispatch.writeAs(
        createSystemUser(ref.tenantId),
        PatSystemApi.revoke,
        { tokenId: ref.tokenId, userId: ref.userId },
      );
      // An unknown or already revoked token is a success with revoked:false; only a real failure throws.
      if (!result.isSuccess) {
        throw new InternalError({
          message: `token revoke failed: ${result.error.code} ${result.error.message}`,
        });
      }
    },
    revokeAllForUser: revokeAllPatTokensForUser,
    unrevokedIds: async (ctx, { tenantId, userId, tokenIds }) => {
      // The system API refuses an empty list.
      if (tokenIds.length === 0) return new Set();
      try {
        const result = await ctx.dispatch.queryAs(
          createSystemUser(tenantId),
          PatSystemApi.unrevokedIds,
          { userId, tokenIds: [...tokenIds] },
        );
        return new Set(result.tokenIds);
      } catch (error) {
        // With the feature off for the tenant, the connections must stay listed so they can still
        // be disconnected; revoking and deleting are not gated.
        if (error instanceof FeatureDisabledError) return new Set(tokenIds);
        throw error;
      }
    },
    deleteEnded: async (dispatch, { tenantId, userId, tokenIds }) => {
      if (tokenIds.length === 0) return 0;
      const result = await dispatch.writeAs(createSystemUser(tenantId), PatSystemApi.deleteEnded, {
        userId,
        tokenIds: [...tokenIds],
      });
      if (!result.isSuccess) {
        throw new InternalError({
          message: `token delete failed: ${result.error.code} ${result.error.message}`,
        });
      }
      return result.data.deleted;
    },
    findByRawToken: async (ctx, tenantId, rawToken) => {
      if (rawToken.length > PAT_FIND_BY_RAW_TOKEN_MAX_LENGTH) return null;
      try {
        return await ctx.dispatch.queryAs(createSystemUser(tenantId), PatSystemApi.findByRawToken, {
          rawToken,
        });
      } catch (error) {
        // RFC 7009 answers 200 for a token nobody knows, also with the token feature off.
        if (error instanceof FeatureDisabledError) return null;
        throw error;
      }
    },
  };
}
