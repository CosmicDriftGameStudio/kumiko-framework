import { defineWriteHandler, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import * as z from "zod";
import { credentialsChangedSince } from "../../shared/index.ts";
import { base32Encode } from "../base32.ts";
import { findUserMfaEmailRow, findUserMfaRow } from "../db/queries.ts";
import { invalidChallengeToken, mfaAlreadyEnabled, mfaOtherFactorActive } from "../errors.ts";
import { verifyMfaPreauthSetupToken } from "../mfa-preauth-setup-token.ts";
import { signMfaSetupToken } from "../mfa-setup-token.ts";
import { buildOtpauthUri } from "../otpauth-uri.ts";
import { generateRecoveryCodes, hashRecoveryCodes } from "../recovery-codes.ts";
import { generateTotpSecret } from "../totp.ts";
import { MFA_SETUP_TOKEN_TTL_MINUTES } from "../web/constants.ts";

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
      const verified = verifyMfaPreauthSetupToken(
        event.payload.preauthSetupToken,
        opts.challengeTokenSecret,
      );
      // Same generic "sign in again" error as an expired/invalid MFA
      // challenge token — both mean the login-flow token expired, no
      // distinct i18n needed.
      if (!verified.ok) return invalidChallengeToken();
      if (
        await credentialsChangedSince(
          ctx.services.redis,
          verified.payload.userId,
          verified.issuedAtMs,
          verified.payload.claimId,
        )
      ) {
        return invalidChallengeToken();
      }
      const { userId, tenantId, claimId, signInMethod } = verified.payload;

      // "system" mode: the guest dispatch identity's own tenantId is
      // meaningless here — the preauthSetupToken is the source of truth
      // for which tenant's row to read, mirroring verify.write.ts.
      const scopedDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId,
        mode: "system",
        reason: "pre-auth MFA setup has no session, the tenant comes from the verified setup token",
      });
      const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
      const existing = await findUserMfaRow(scopedDb, scopedUser);
      if (existing) return mfaAlreadyEnabled();
      if (await findUserMfaEmailRow(scopedDb, scopedUser)) {
        return mfaOtherFactorActive();
      }

      const secret = generateTotpSecret();
      const recoveryCodes = generateRecoveryCodes();
      const recoveryCodeHashes = await hashRecoveryCodes(recoveryCodes);

      const { token: setupToken } = signMfaSetupToken(
        {
          userId,
          totpSecretBase32: base32Encode(secret),
          recoveryCodeHashes,
          tenantId,
          ...(claimId !== undefined && { claimId }),
          ...(signInMethod !== undefined && { signInMethod }),
        },
        MFA_SETUP_TOKEN_TTL_MINUTES,
        opts.setupTokenSecret,
      );

      return {
        isSuccess: true,
        data: {
          setupToken,
          otpauthUri: buildOtpauthUri({
            issuer: opts.issuer,
            accountLabel: event.payload.accountLabel,
            secret,
          }),
          // Plaintext — this is the one and only time these are shown.
          recoveryCodes,
        },
      };
    },
  });
}
