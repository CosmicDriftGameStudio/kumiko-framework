import { defineWriteHandler, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import * as z from "zod";
import { credentialsChangedSince } from "../../shared/index.ts";
import { findUserMfaEmailRow } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import {
  claimResendSlot,
  loadMfaMailTarget,
  maskEmailAddress,
  mfaEmailChallengeCodes,
} from "../email-factor.ts";
import { invalidChallengeToken, resendTooSoon } from "../errors.ts";
import { lockoutFailure, redisMissing } from "../handler-steps.ts";
import { signMfaChallengeToken, verifyMfaChallengeToken } from "../mfa-challenge-token.ts";
import {
  MFA_CHALLENGE_TOKEN_TTL_MINUTES,
  MFA_EMAIL_RESEND_COOLDOWN_SECONDS,
} from "../web/constants.ts";
import type { EmailChallengeOptions } from "./challenge-info.query.ts";

export function createEmailChallengeResendHandler(
  opts: EmailChallengeOptions & { readonly issuer: string },
) {
  return defineWriteHandler({
    name: "email-challenge-resend",
    returnsSecret: true,
    schema: z.object({ challengeToken: z.string().min(1) }),
    access: { roles: ["anonymous"], personalData: "public-intake" },
    tenantlessAnonymous: true,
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
      const { redis } = ctx.services;
      const { payload, issuedAtMs } = verified;
      if (await credentialsChangedSince(redis, payload.userId, issuedAtMs)) {
        return invalidChallengeToken();
      }
      const { userId, tenantId, method, requestId, signInMethod } = payload;
      if (method !== "email" || requestId === undefined) return invalidChallengeToken();

      if (!redis) return redisMissing("email-challenge-resend requires ctx.services.redis");

      const locked = await lockoutFailure(redis, userId);
      if (locked) return locked;

      if (!(await claimResendSlot(redis, userId))) {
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

      await mfaEmailChallengeCodes.revoke(redis, requestId);
      const issued = await mfaEmailChallengeCodes.issue(redis, userId);
      await sendMfaEmailCode(ctx, {
        email: target.email,
        code: issued.code,
        appName: opts.issuer,
        userLocale: target.locale,
      });

      const maskedEmail = maskEmailAddress(target.email);
      const { token } = signMfaChallengeToken(
        {
          userId,
          tenantId,
          method: "email",
          requestId: issued.requestId,
          maskedEmail,
          ...(signInMethod !== undefined && { signInMethod }),
        },
        MFA_CHALLENGE_TOKEN_TTL_MINUTES,
        opts.challengeTokenSecret,
      );
      return { isSuccess: true, data: { challengeToken: token, maskedEmail } };
    },
  });
}
