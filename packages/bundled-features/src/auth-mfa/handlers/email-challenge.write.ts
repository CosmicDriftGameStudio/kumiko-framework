import {
  defineQueryHandler,
  defineWriteHandler,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import * as z from "zod";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import {
  claimResendSlot,
  loadMfaMailTarget,
  maskEmailAddress,
  mfaEmailChallengeCodes,
} from "../email-factor.ts";
import { invalidChallengeToken, resendTooSoon, tooManyAttempts } from "../errors.ts";
import { signMfaChallengeToken, verifyMfaChallengeToken } from "../mfa-challenge-token.ts";
import { getMfaVerifyLockoutState } from "../mfa-verify-attempts.ts";
import {
  MFA_CHALLENGE_TOKEN_TTL_MINUTES,
  MFA_EMAIL_RESEND_COOLDOWN_SECONDS,
} from "../web/constants.ts";

export type EmailChallengeOptions = { readonly challengeTokenSecret: string };

// Tells the client which prompt to show for a challenge token (login returns
// only the opaque token). An unusable token answers method null.
export function createChallengeInfoQuery(opts: EmailChallengeOptions) {
  return defineQueryHandler({
    name: "challenge-info",
    schema: z.object({ challengeToken: z.string().min(1) }),
    outputSchema: z.object({
      method: z.enum(["totp", "email"]).nullable(),
      maskedEmail: z.string().optional(),
    }),
    access: { roles: ["anonymous"], anySignedIn: true },
    rateLimit: { per: "ip+handler", limit: 30, windowSeconds: 60 },
    description:
      "Reports which second-factor prompt a sign-in challenge token needs (authenticator code or code mailed to the account) and, for mailed codes, the masked address; readable before sign-in.",
    handler: async (query) => {
      const verified = verifyMfaChallengeToken(
        query.payload.challengeToken,
        opts.challengeTokenSecret,
      );
      if (!verified.ok) return { method: null };
      const { method, maskedEmail } = verified.payload;
      if (method === "email" && maskedEmail !== undefined) {
        return { method: "email" as const, maskedEmail };
      }
      return { method: "totp" as const };
    },
  });
}

export function createEmailChallengeResendHandler(opts: EmailChallengeOptions) {
  return defineWriteHandler({
    name: "email-challenge-resend",
    schema: z.object({ challengeToken: z.string().min(1) }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    rateLimit: { per: "ip+handler", limit: 5, windowSeconds: 300 },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        "Pre-auth MFA step has no session yet — reads the account address via ctx.dispatch.queryAs(SYSTEM, " +
        "user:findForAuth) and the e-mail factor enrollment of the tenant named in the signed challenge " +
        "token, not the guest dispatch tenant.",
    },
    description:
      "Mails a fresh sign-in code for an e-mail two-factor challenge: the old code stops working and a new challenge token comes back; throttled per account.",
    agent: { expose: false },
    handler: async (event, ctx) => {
      const verified = verifyMfaChallengeToken(
        event.payload.challengeToken,
        opts.challengeTokenSecret,
      );
      if (!verified.ok) return invalidChallengeToken();
      const { userId, tenantId, method, requestId } = verified.payload;
      if (method !== "email" || requestId === undefined) return invalidChallengeToken();

      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "email-challenge-resend requires ctx.services.redis" }),
        );
      }

      const state = await getMfaVerifyLockoutState(ctx.services.redis, userId);
      if (state?.lockedUntil !== null && state?.lockedUntil !== undefined) {
        const now = Date.now();
        if (state.lockedUntil > now) {
          return tooManyAttempts(Math.max(1, Math.ceil((state.lockedUntil - now) / 1000)));
        }
      }

      if (!(await claimResendSlot(ctx.services.redis, userId))) {
        return resendTooSoon(MFA_EMAIL_RESEND_COOLDOWN_SECONDS);
      }

      const scopedDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId,
        mode: "system",
        reason: "MFA challenge has no session, the tenant comes from the verified challenge token",
      });
      const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
      if (!(await findUserMfaEmailRow(scopedDb, scopedUser))) return invalidChallengeToken();

      const target = await loadMfaMailTarget(ctx, userId, tenantId);
      if (target === null) return invalidChallengeToken();

      await mfaEmailChallengeCodes.revoke(ctx.services.redis, requestId);
      const issued = await mfaEmailChallengeCodes.issue(ctx.services.redis, userId);
      await sendMfaEmailCode(ctx, {
        email: target.email,
        code: issued.code,
        userLocale: target.locale,
      });

      const maskedEmail = maskEmailAddress(target.email);
      const { token } = signMfaChallengeToken(
        { userId, tenantId, method: "email", requestId: issued.requestId, maskedEmail },
        MFA_CHALLENGE_TOKEN_TTL_MINUTES,
        opts.challengeTokenSecret,
      );
      return { isSuccess: true, data: { challengeToken: token, maskedEmail } };
    },
  });
}
