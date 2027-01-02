import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { findUserMfaRow } from "../db/queries.ts";
import { invalidTotpCode, mfaNotEnabled } from "../errors.ts";
import { redisMissing, revokeOtherCredentials } from "../handler-steps.ts";
import { generateRecoveryCodes, hashRecoveryCodes } from "../recovery-codes.ts";
import { encodeRecoveryCodes, userMfaEntity, userMfaTable } from "../schema/user-mfa.ts";
import { verifyMfaFactor } from "../verify-factor.ts";

const executor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

// Invalidates ALL existing recovery codes (even unused ones) and issues a
// fresh set of 8 — the standard response to "I think my recovery codes
// leaked" without having to disable+re-enable TOTP itself.
export function createRegenerateRecoveryHandler() {
  return defineWriteHandler({
    name: "regenerate-recovery",
    returnsSecret: true,
    schema: z.object({ code: z.string().min(6).max(9) }),
    rateLimit: { per: "user+handler", limit: 5, windowSeconds: 300 },
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may regenerate only their own recovery codes after proving " +
          "possession of a TOTP or recovery code; the handler looks up the caller's own user-mfa row",
      },
    },
    description:
      "Destroys every existing recovery code of the caller, including unused ones, and returns a fresh set once in plaintext; use it when recovery codes may have leaked but TOTP itself should stay enrolled.",
    // Returns a fresh set of plaintext recovery codes — same transcript leak as
    // enable-start.
    agent: { expose: false },
    handler: async (event, ctx) => {
      const row = await findUserMfaRow(ctx.db, event.user);
      if (!row) return mfaNotEnabled();

      // Not optional: a code observed once could be replayed within its time window
      // to replace the recovery codes.
      const { redis } = ctx.services;
      if (!redis) {
        return redisMissing(
          "regenerate-recovery (mfa) requires ctx.services.redis for TOTP replay protection",
        );
      }
      const replay = { redis, userId: event.user.id };
      const proof = await verifyMfaFactor(row, event.payload.code, replay);
      if (!proof.ok) return invalidTotpCode();

      const recoveryCodes = generateRecoveryCodes();
      const hashes = await hashRecoveryCodes(recoveryCodes);
      const result = await executor.update(
        {
          id: row.id,
          version: row.version,
          changes: { recoveryCodes: encodeRecoveryCodes(hashes) },
        },
        event.user,
        ctx.db,
      );
      if (!result.isSuccess) return result;

      await revokeOtherCredentials(ctx, ctx.db.unsafeRawAllTenants(), event.user);
      // In plaintext: shown once, like the codes of the enrollment.
      return { isSuccess: true, data: { recoveryCodes } };
    },
  });
}
