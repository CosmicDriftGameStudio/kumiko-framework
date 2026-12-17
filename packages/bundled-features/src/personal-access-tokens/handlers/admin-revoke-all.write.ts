import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { refuseTokenSession } from "../../shared/index.ts";
import { revokeAllPatTokensOfTenantInHandler } from "../revoke-for-tenant.ts";
import { API_TOKEN_SOURCE } from "../web/constants.ts";

export const adminRevokeAllPatWrite = defineWriteHandler({
  name: "admin-revoke-all",
  schema: z.object({}),
  access: { roles: access.admin },
  description:
    "Revokes every live personal access token of the caller's tenant at once, whoever minted it, so the next request with any of them is refused; use it when a token may have leaked and the holder is unknown. Tokens of other tenants stay valid.",
  agent: { expose: false, risk: "high" },
  handler: async (event, ctx) => {
    refuseTokenSession(event.user);
    const revoked = await revokeAllPatTokensOfTenantInHandler(
      ctx,
      event.user.tenantId,
      event.user.id,
    );
    if (revoked > 0) await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
    return { isSuccess: true as const, data: { revoked } };
  },
});
