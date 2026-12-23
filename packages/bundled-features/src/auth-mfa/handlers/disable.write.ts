import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findUserMfaRow } from "../db/queries.ts";
import { invalidTotpCode, mfaNotEnabled } from "../errors.ts";
import { redisMissing, revokeOtherCredentials } from "../handler-steps.ts";
import { userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { verifyMfaFactor } from "../verify-factor.ts";

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

// A TOTP code or a recovery code both prove possession of the second
// factor — either is accepted to turn MFA back off. Password alone is NOT
// enough: that would make MFA worthless against exactly the "stolen
// password" scenario it exists to defend.
export function createDisableHandler() {
  return defineWriteHandler({
    name: "disable",
    schema: z.object({ code: z.string().min(6).max(9) }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may disable only their own MFA enrollment after proving " +
          "possession of a TOTP or recovery code; the handler looks up and removes the caller's own user-mfa row",
      },
    },
    description:
      "Removes the caller's TOTP enrollment for good after they prove possession with a TOTP or recovery code, and signs their other sessions and access tokens out; use it when a user wants two-factor authentication turned off.",
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const row = await findUserMfaRow(ctx.db, event.user);
      if (!row) return mfaNotEnabled();

      // Not optional here either: a code observed once could be replayed within its time window
      // to turn MFA off.
      const { redis } = ctx.services;
      if (!redis) {
        return redisMissing("disable (mfa) requires ctx.services.redis for TOTP replay protection");
      }
      const replay = { redis, userId: event.user.id };
      const proof = await verifyMfaFactor(row, event.payload.code, replay);
      if (!proof.ok) return invalidTotpCode();

      const result = await executor.delete({ id: row.id }, event.user, ctx.db);
      if (!result.isSuccess) return result;

      await revokeOtherCredentials(ctx, ctx.db.unsafeRawAllTenants(), event.user);
      return { isSuccess: true, data: { disabled: true } };
    },
  });
}
