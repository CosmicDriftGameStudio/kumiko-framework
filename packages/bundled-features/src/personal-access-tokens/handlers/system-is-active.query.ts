import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { isExpiredAt } from "../expiry.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemIsActivePayloadSchema } from "../system-schemas.ts";

export const systemIsActivePatQuery = defineQueryHandler({
  name: "system-is-active",
  schema: patSystemIsActivePayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  agent: { expose: false },
  description:
    "Tells server-side code whether an MCP token of the tenant is neither revoked nor expired; not reachable over HTTP.",
  handler: async (query, ctx) => {
    const row = await fetchOne<{
      kind: string;
      revokedAt: unknown;
      expiresAt: { epochMilliseconds: number } | null;
    }>(ctx.db, apiTokenTable, { id: query.payload.tokenId, tenantId: query.user.tenantId });
    return {
      active:
        row !== undefined &&
        row.kind === "mcp" &&
        row.revokedAt === null &&
        !isExpiredAt(row.expiresAt),
    };
  },
});
