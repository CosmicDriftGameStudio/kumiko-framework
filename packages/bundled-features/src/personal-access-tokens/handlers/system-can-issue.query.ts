import { defineQueryHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { resolveLiveTenantRoles } from "../../tenant/index.ts";
import { isMcpOffForTenant, mcpTokenSlots } from "../mcp-token-rules.ts";
import type { PatSystemCanIssueResult } from "../system-api.ts";
import { patSystemCanIssuePayloadSchema } from "../system-schemas.ts";
import { PatErrors, type PatKind } from "../web/constants.ts";

// The member-related rules of system-issue, so a caller can refuse before it asks the member for
// consent. Writes and reserves nothing: system-issue checks again.
export function createPatSystemCanIssueQuery(opts: { readonly kinds: readonly PatKind[] }) {
  return defineQueryHandler({
    name: "system-can-issue",
    schema: patSystemCanIssuePayloadSchema,
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    agent: { expose: false },
    description:
      "Tells server-side code whether an MCP token could be issued for a user in the tenant right now (MCP on, member, limit not reached) without creating one; not reachable over HTTP.",
    handler: async (query, ctx): Promise<PatSystemCanIssueResult> => {
      if (!opts.kinds.includes("mcp")) return { ok: false, reason: PatErrors.kindNotAllowed };
      if (await isMcpOffForTenant(ctx)) return { ok: false, reason: PatErrors.mcpNotEnabled };
      const { userId } = query.payload;
      const tenantId = query.user.tenantId;
      const member = await resolveLiveTenantRoles(ctx.db, userId, tenantId);
      if (member.kind !== "active") return { ok: false, reason: PatErrors.notAMember };
      const { isFull } = await mcpTokenSlots(ctx, { id: userId, tenantId });
      return isFull ? { ok: false, reason: PatErrors.mcpTokenLimitReached } : { ok: true };
    },
  });
}
