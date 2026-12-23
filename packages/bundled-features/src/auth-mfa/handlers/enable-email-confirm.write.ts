import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findActiveMfaFactor } from "../db/queries.ts";
import { enrollmentFailure, mfaAlreadyEnabled, mfaOtherFactorActive } from "../errors.ts";
import { mailedCodeFailure, redisMissing, revokeOtherCredentials } from "../handler-steps.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";

const executor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

export function createEnableEmailConfirmHandler() {
  return defineWriteHandler({
    name: "enable-email-confirm",
    schema: z.object({ requestId: z.string().min(1).max(64), code: z.string().min(6).max(12) }),
    rateLimit: { per: "user+handler", limit: 10, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may complete their own e-mail factor enrollment; the mailed code " +
          "is bound to the caller's id and a code issued for another user is rejected",
      },
    },
    description:
      "Completes e-mail code two-factor enrollment for the signed-in user by checking the mailed code, then stores the factor and signs every other session and access token out.",
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      if (!redis) return redisMissing("enable-email-confirm requires ctx.services.redis");

      const codeFailure = await mailedCodeFailure(redis, event.user, "setup", event.payload);
      if (codeFailure) return codeFailure;

      const active = await findActiveMfaFactor(ctx.db, event.user);
      if (active === "totp") return mfaOtherFactorActive();
      if (active === "email") return mfaAlreadyEnabled();

      const result = await executor.create(
        { userId: event.user.id, enabledAt: Temporal.Now.instant(), lastUsedAt: null },
        event.user,
        ctx.db,
      );
      if (!result.isSuccess) return enrollmentFailure(result);

      await revokeOtherCredentials(ctx, ctx.db.unsafeRawAllTenants(), event.user);
      return { isSuccess: true, data: { enabled: true } };
    },
  });
}
