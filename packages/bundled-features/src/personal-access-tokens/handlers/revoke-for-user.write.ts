import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { refuseTokenSession } from "../../shared/index.ts";
import { revokePatTokensOfUserInTenant } from "../revoke-for-user.ts";

// Privileged-only: called by other features (tenant remove-member, auth-mfa admin-reset) as the system user, because the
// pat-revoked event may only be appended from inside this feature. dispatchOnly keeps it off HTTP: no screen calls it, and
// an app with the feature switched off would otherwise answer feature_disabled before the role check.
export const revokePatForUserWrite = defineWriteHandler({
  name: "revoke-for-user",
  schema: z.object({ userId: z.string().min(1) }),
  access: { roles: access.privileged },
  dispatchOnly: true,
  description:
    "Revokes every live personal access token a named user holds in the caller's tenant, leaving their tokens in other tenants alone; use it when an operator resets a member's account access.",
  agent: { expose: false, risk: "high" },
  handler: async (event, ctx) => {
    refuseTokenSession(event.user);
    const revoked = await revokePatTokensOfUserInTenant(
      ctx,
      event.payload.userId,
      event.user.tenantId,
    );
    return { isSuccess: true as const, data: { revoked } };
  },
});
