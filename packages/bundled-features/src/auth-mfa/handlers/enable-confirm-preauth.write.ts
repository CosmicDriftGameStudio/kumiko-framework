import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { burnToken, credentialsChangedSince } from "../../shared/index.ts";
import { base32Decode } from "../base32.ts";
import { MFA_CREDENTIAL_REVOKE_REASON } from "../credential-revoke-reason.ts";
import { invalidSetupToken, invalidTotpCode } from "../errors.ts";
import {
  completeBlockedLogin,
  lockoutFailure,
  preauthSetupScope,
  redisMissing,
  storeTotpFactor,
  totpEnrollmentBlocked,
} from "../handler-steps.ts";
import { verifyMfaEmailSetupToken } from "../mfa-email-setup-token.ts";
import { verifyMfaSetupToken } from "../mfa-setup-token.ts";
import { recordFailedMfaVerifyAttempt } from "../mfa-verify-attempts.ts";
import { resolveSessionSeed } from "../resolve-session-seed.ts";
import { verifyTotp } from "../totp.ts";
import { MFA_VERIFY_LOCKOUT_MINUTES, MFA_VERIFY_MAX_ATTEMPTS } from "../web/constants.ts";
import { confirmEmailEnrollmentPreauth } from "./enable-email-preauth.write.ts";

export type EnableConfirmPreauthOptions = {
  // Must match the secret enable-start-preauth.write.ts signs setupTokens
  // with — same secret + format as the session-authed enable-confirm.
  readonly setupTokenSecret: string;
  readonly maxAttempts?: number;
  readonly lockoutMinutes?: number;
};

// Pre-auth twin of enable-confirm.write.ts: identity comes from the setupToken, there is no session
// yet. A successful call completes the blocked login, so it also derives the session.
export function createEnableConfirmPreauthHandler(opts: EnableConfirmPreauthOptions) {
  const maxAttempts = opts.maxAttempts ?? MFA_VERIFY_MAX_ATTEMPTS;
  const lockoutMinutes = opts.lockoutMinutes ?? MFA_VERIFY_LOCKOUT_MINUTES;

  return defineWriteHandler({
    name: "enable-confirm-preauth",
    schema: z.object({
      setupToken: z.string().min(1),
      code: z.string().length(6),
    }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Pre-auth MFA enrollment step has no session yet — re-checks status via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) and membership via ctx.auth.resolveActiveMembership for the setup token's user. " +
        "Also reads the MFA enrollment of the tenant named in the signed login/setup token, not the " +
        "guest dispatch tenant. On success " +
        MFA_CREDENTIAL_REVOKE_REASON,
    },
    description:
      "Completes the enrollment that unblocks a sign-in forced into two-factor setup: verifies the code against the pre-auth setup token, stores the factor and derives the session the blocked login never got.",
    // Payload carries the pre-auth setup token and the TOTP code; the call mints a session.
    agent: { expose: false },
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      // The e-mail factor's setup token shares this route (see mfa-email-setup-token.ts).
      const emailSetup = verifyMfaEmailSetupToken(event.payload.setupToken, opts.setupTokenSecret);
      if (emailSetup.ok) {
        const { payload, issuedAtMs } = emailSetup;
        if (await credentialsChangedSince(redis, payload.userId, issuedAtMs, payload.claimId)) {
          return invalidSetupToken();
        }
        return confirmEmailEnrollmentPreauth(ctx, payload, event.payload.code);
      }

      const verify = verifyMfaSetupToken(event.payload.setupToken, opts.setupTokenSecret);
      if (!verify.ok) return invalidSetupToken();
      const { userId, tenantId, claimId, signInMethod, totpSecretBase32 } = verify.payload;
      // Only a token of the session-authed enable-start names no tenant; it does not belong here.
      if (tenantId === undefined) return invalidSetupToken();
      if (await credentialsChangedSince(redis, userId, verify.issuedAtMs, claimId)) {
        return invalidSetupToken();
      }

      // No JWT and no challenge token stand before this endpoint, a 6-digit code is its only
      // secret. The route's IP limit is no substitute: it resets on every success.
      if (!redis) {
        return redisMissing(
          "enable-confirm-preauth requires ctx.services.redis for the brute-force cap and single-use burn",
        );
      }

      const locked = await lockoutFailure(redis, userId);
      if (locked) return locked;

      if (verifyTotp(base32Decode(totpSecretBase32), event.payload.code) === false) {
        await recordFailedMfaVerifyAttempt(redis, userId, maxAttempts, lockoutMinutes);
        return invalidTotpCode();
      }

      const burned = await burnToken(redis, "mfa-setup", userId, verify.expiresAtMs);
      if (burned === "already-used") return invalidSetupToken();

      const runner = ctx.db.unsafeRawAllTenants();
      const { scopedDb, scopedUser } = preauthSetupScope(runner, userId, tenantId);
      const blocked = await totpEnrollmentBlocked(scopedDb, scopedUser);
      if (blocked) return blocked;

      // Before the write: an account restricted or removed since the setup started must not end up
      // with a stored factor, which would block every later enrollment. Its token is burned already.
      const seed = await resolveSessionSeed(ctx, userId, tenantId);
      if (seed === null) return invalidSetupToken();

      const failure = await storeTotpFactor(scopedDb, scopedUser, verify.payload);
      if (failure) return failure;

      return completeBlockedLogin(ctx, redis, runner, seed, signInMethod);
    },
  });
}
