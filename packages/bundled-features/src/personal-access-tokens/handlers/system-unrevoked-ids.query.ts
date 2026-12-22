import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemUnrevokedIdsPayloadSchema } from "../system-schemas.ts";

// Expired tokens stay in the answer: system-rekey revives them, so their connection still exists.
export const systemUnrevokedIdsPatQuery = defineQueryHandler({
  name: "system-unrevoked-ids",
  schema: patSystemUnrevokedIdsPayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  agent: { expose: false },
  description:
    "Tells server-side code which of the given ids are not revoked MCP tokens (expired ones included) of the user in the tenant; not reachable over HTTP.",
  handler: async (query, ctx) => {
    const rows = await selectMany<{ id: string }>(ctx.db, apiTokenTable, {
      id: { in: query.payload.tokenIds },
      userId: query.payload.userId,
      tenantId: query.user.tenantId,
      kind: "mcp",
      revokedAt: null,
    });
    return { tokenIds: rows.map((row) => row.id) };
  },
});
