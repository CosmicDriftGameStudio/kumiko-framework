import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { invalidChallengeToken } from "../errors.ts";
import {
  newTotpSetup,
  preauthSetupScope,
  readPreauthSetupToken,
  totpEnrollmentBlocked,
} from "../handler-steps.ts";

const ENABLE_START_PREAUTH_TENANT_REASON =
  "reads the MFA enrollment of the tenant named in the signed login/setup token, not the guest dispatch tenant";

export type EnableStartPreauthOptions = {
  // Verifies the incoming preauthSetupToken — must match login.write.ts's
  // mfaStatusChecker (challengeTokenSecret), NOT setupTokenSecret.
  readonly challengeTokenSecret: string;
  // Signs the outgoing secret-carrying setupToken — same secret + token
  // format as enable-start.write.ts, so the later pre-auth confirm step can
  // verify it with the existing verifyMfaSetupToken.
  readonly setupTokenSecret: string;
  readonly issuer: string;
};

// Pre-auth twin of enable-start.write.ts: identity comes from a verified
// preauthSetupToken (minted by login.write.ts when enforcement policy
// blocks an unenrolled user), not from event.user — there is no session at
// this point. Runs pre-session the same way verify.write.ts does (dispatched
// by the framework's /auth/mfa/preauth-enable-start route with the
// anonymous identity).
export function createEnableStartPreauthHandler(opts: EnableStartPreauthOptions) {
  return defineWriteHandler({
    name: "enable-start-preauth",
    returnsSecret: true,
    schema: z.object({
      preauthSetupToken: z.string().min(1),
      accountLabel: z.string().min(1).max(200),
    }),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    description:
      "Begins TOTP enrollment for a user whose sign-in was blocked because the tenant requires two-factor authentication, taking identity from the pre-auth token login issued instead of from a session.",
    // Same secret-bearing result as enable-start.
    agent: { expose: false },
    escapeHatch: {
      grants: ["unsafeRaw"],
      reason: ENABLE_START_PREAUTH_TENANT_REASON,
    },
    handler: async (event, ctx) => {
      const token = await readPreauthSetupToken(
        ctx.services.redis,
        event.payload.preauthSetupToken,
        opts.challengeTokenSecret,
      );
      if (token === null) return invalidChallengeToken();
      const { userId, tenantId, claimId, signInMethod } = token;

      const { scopedDb, scopedUser } = preauthSetupScope(
        ctx.db.unsafeRawAllTenants(),
        userId,
        tenantId,
      );
      const blocked = await totpEnrollmentBlocked(scopedDb, scopedUser);
      if (blocked) return blocked;

      const { setup } = await newTotpSetup(
        {
          userId,
          tenantId,
          ...(claimId !== undefined && { claimId }),
          ...(signInMethod !== undefined && { signInMethod }),
        },
        event.payload.accountLabel,
        opts,
      );
      return { isSuccess: true, data: setup };
    },
  });
}
