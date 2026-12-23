import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { mfaNotEnabled } from "../errors.ts";
import { mailedCodeFailure, redisMissing, revokeOtherCredentials } from "../handler-steps.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";

const executor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

export function createDisableEmailConfirmHandler() {
  return defineWriteHandler({
    name: "disable-email-confirm",
    schema: z.object({ requestId: z.string().min(1).max(64), code: z.string().min(6).max(12) }),
    rateLimit: { per: "user+handler", limit: 10, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may turn off only their own e-mail factor after entering a code mailed to them; the handler removes the caller's own user-mfa-email row",
      },
    },
    description:
      "Turns off the caller's e-mail code two-factor factor for good after they enter the code mailed by disable-email-start, and signs their other sessions and access tokens out.",
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      if (!redis) return redisMissing("disable-email-confirm requires ctx.services.redis");

      const row = await findUserMfaEmailRow(ctx.db, event.user);
      if (!row) return mfaNotEnabled();

      const codeFailure = await mailedCodeFailure(redis, event.user, "disable", event.payload);
      if (codeFailure) return codeFailure;

      const result = await executor.delete({ id: row.id }, event.user, ctx.db);
      if (!result.isSuccess) return result;

      await revokeOtherCredentials(ctx, ctx.db.unsafeRawAllTenants(), event.user);
      return { isSuccess: true, data: { disabled: true } };
    },
  });
}
