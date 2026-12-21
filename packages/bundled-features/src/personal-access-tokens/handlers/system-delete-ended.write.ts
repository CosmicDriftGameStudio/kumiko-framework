import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemDeleteEndedPayloadSchema } from "../system-schemas.ts";
import { API_TOKEN_SOURCE } from "../web/constants.ts";

// runsWhenFeatureOff: deleting an ended token grants nothing, like system-revoke.
export const systemDeleteEndedPatWrite = defineWriteHandler({
  name: "system-delete-ended",
  schema: patSystemDeleteEndedPayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  runsWhenFeatureOff: true,
  agent: { expose: false },
  description:
    "Deletes those of the given MCP tokens of the user in the tenant that are revoked or expired, for server-side code such as an authorization server; active and other tokens stay; not reachable over HTTP.",
  handler: async (event, ctx) => {
    const owned = {
      id: { in: event.payload.tokenIds },
      userId: event.payload.userId,
      tenantId: event.user.tenantId,
      kind: "mcp",
    };
    // The end condition is part of each DELETE, so a parallel rekey cannot lose a revived token.
    const revoked = await deleteMany(ctx.db, apiTokenTable, {
      ...owned,
      revokedAt: { ne: null },
    });
    const expired = await deleteMany(ctx.db, apiTokenTable, {
      ...owned,
      expiresAt: { lt: Temporal.Now.instant() },
    });
    const deleted = revoked + expired;
    if (deleted > 0) await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
    return { isSuccess: true as const, data: { deleted } };
  },
});
