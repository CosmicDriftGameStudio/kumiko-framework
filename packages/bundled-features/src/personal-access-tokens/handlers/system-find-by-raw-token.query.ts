import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { hashPatToken } from "../hash.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import { patSystemFindByRawTokenPayloadSchema } from "../system-schemas.ts";
import { MCP_TOKEN_PREFIX } from "../web/constants.ts";

// Compares hashes only, through the same unique-index point read the resolver uses: the plaintext
// is never stored and no comparison runs on it.
export const systemFindByRawTokenPatQuery = defineQueryHandler({
  name: "system-find-by-raw-token",
  schema: patSystemFindByRawTokenPayloadSchema,
  access: { roles: [SYSTEM_ROLE] },
  dispatchOnly: true,
  agent: { expose: false },
  description:
    "Finds the id and owner of the MCP token of the tenant that a plaintext token belongs to, revoked or expired ones included; answers null for an unknown token; not reachable over HTTP.",
  handler: async (query, ctx) => {
    if (!query.payload.rawToken.startsWith(MCP_TOKEN_PREFIX)) return null;
    const row = await fetchOne<{ id: string; userId: string; kind: string }>(
      ctx.db,
      apiTokenTable,
      {
        tokenHash: hashPatToken(query.payload.rawToken),
        tenantId: query.user.tenantId,
      },
    );
    if (row === undefined || row.kind !== "mcp") return null;
    return { tokenId: row.id, userId: row.userId };
  },
});
