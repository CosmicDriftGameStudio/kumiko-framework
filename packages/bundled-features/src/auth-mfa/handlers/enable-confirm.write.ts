import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { burnToken } from "../../shared/index.ts";
import { base32Decode } from "../base32.ts";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { invalidSetupToken, invalidTotpCode } from "../errors.ts";
import {
  redisMissing,
  revokeOtherCredentials,
  storeTotpFactor,
  totpEnrollmentBlocked,
} from "../handler-steps.ts";
import { verifyMfaSetupToken } from "../mfa-setup-token.ts";
import { verifyTotp } from "../totp.ts";

export type EnableConfirmOptions = {
  readonly setupTokenSecret: string;
};

export function createEnableConfirmHandler(opts: EnableConfirmOptions) {
  return defineWriteHandler({
    name: "enable-confirm",
    schema: z.object({
      setupToken: z.string().min(1),
      code: z.string().length(6),
    }),
    escapeHatch: { grants: ["unsafeRaw"], reason: MFA_CREDENTIAL_REVOKE_REASON },
    access: {
      openToAll: {
        reason:
          "each signed-in user may complete their own MFA enrollment; the setup token is bound " +
          "to the caller's id and any token minted for another user is rejected",
      },
    },
    description:
      "Completes TOTP enrollment for the signed-in user by checking a code against the secret carried in the setup token from enable-start, then storing the factor and signing every other session and access token out.",
    // Changes the caller's authentication state and signs their other sessions out.
    agent: { expose: false, risk: "high" },
    handler: async (event, ctx) => {
      const verify = verifyMfaSetupToken(event.payload.setupToken, opts.setupTokenSecret);
      // The user check guards against a leaked or shared token; the HMAC rules out tampering only.
      if (!verify.ok || verify.payload.userId !== event.user.id) return invalidSetupToken();

      const { redis } = ctx.services;
      if (!redis) {
        return redisMissing(
          "enable-confirm requires ctx.services.redis for the single-use setup-token burn",
        );
      }

      const secret = base32Decode(verify.payload.totpSecretBase32);
      if (verifyTotp(secret, event.payload.code) === false) return invalidTotpCode();

      // Single use: otherwise a secret discarded by `disable` could be enrolled again, and two
      // parallel confirms would both reach the write. A later failure leaves the token burned;
      // enable-start mints a fresh one.
      const burned = await burnToken(redis, "mfa-setup", event.user.id, verify.expiresAtMs);
      if (burned === "already-used") return invalidSetupToken();

      const blocked = await totpEnrollmentBlocked(ctx.db, event.user);
      if (blocked) return blocked;
      const failure = await storeTotpFactor(ctx.db, event.user, verify.payload);
      if (failure) return failure;

      await revokeOtherCredentials(ctx, ctx.db.unsafeRawAllTenants(), event.user);
      return { isSuccess: true, data: { enabled: true } };
    },
  });
}
