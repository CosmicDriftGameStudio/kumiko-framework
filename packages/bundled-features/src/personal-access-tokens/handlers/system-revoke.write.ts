import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { appendRevokedEventsInHandler, type RevokedRow } from "../revoked-token-events.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemRevokePayloadSchema } from "../system-schemas.ts";
import { API_TOKEN_SOURCE } from "../web/constants.ts";

// runsWhenFeatureOff: a revocation only removes access, like revoke-for-user.
export const systemRevokePatWrite = defineWriteHandler({
  name: "system-revoke",
  schema: patSystemRevokePayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  runsWhenFeatureOff: true,
  agent: { expose: false },
  description:
    "Revokes one MCP token of the given user in the tenant for server-side code such as an authorization server; answers revoked false when it was already revoked, is no MCP token, belongs to another user or does not exist; not reachable over HTTP.",
  handler: async (event, ctx) => {
    const updated = await updateMany<RevokedRow>(
      ctx.db,
      apiTokenTable,
      { revokedAt: Temporal.Now.instant() },
      {
        id: event.payload.tokenId,
        userId: event.payload.userId,
        tenantId: event.user.tenantId,
        kind: "mcp",
        revokedAt: null,
      },
    );
    await appendRevokedEventsInHandler(ctx.events, updated);
    if (updated.length > 0) await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
    return { isSuccess: true as const, data: { revoked: updated.length > 0 } };
  },
});
