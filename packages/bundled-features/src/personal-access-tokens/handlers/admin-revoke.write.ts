import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { refuseTokenSession } from "../../shared/index.ts";
import { revokePatTokenOfTenantInHandler } from "../revoke-for-tenant.ts";
import { API_TOKEN_ENTITY_NAME, API_TOKEN_SOURCE, PatErrors } from "../web/constants.ts";

export const adminRevokePatWrite = defineWriteHandler({
  name: "admin-revoke",
  schema: z.object({ id: z.uuid() }),
  access: { roles: access.admin },
  description:
    "Revokes one personal access token of the caller's tenant, whoever minted it, so the next request with it is refused; use it when a single token leaked or misbehaves. Tokens of other tenants cannot be reached.",
  agent: { expose: false, risk: "high" },
  handler: async (event, ctx) => {
    refuseTokenSession(event.user);
    const revoked = await revokePatTokenOfTenantInHandler(
      ctx,
      event.user.tenantId,
      event.payload.id,
      event.user.id,
    );
    if (revoked) {
      await ctx.services.liveSources?.changed(API_TOKEN_SOURCE);
      return { isSuccess: true as const, data: { id: event.payload.id } };
    }
    return writeFailure(
      new UnprocessableError(PatErrors.ownershipDenied, {
        i18nKey: "errors.ownershipDenied",
        details: {
          scope: "entity",
          entityName: API_TOKEN_ENTITY_NAME,
          action: "admin-revoke",
          userId: event.user.id,
        },
      }),
    );
  },
});
