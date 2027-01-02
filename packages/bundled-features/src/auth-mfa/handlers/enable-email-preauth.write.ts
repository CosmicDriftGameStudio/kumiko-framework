import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { findActiveMfaFactor } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import { loadMfaMailTarget, maskEmailAddress, mfaEmailEnrollCodes } from "../email-factor.ts";
import {
  emailCodeExpired,
  enrollmentFailure,
  invalidChallengeToken,
  invalidEmailCode,
  mfaAlreadyEnabled,
  noEmailAddress,
} from "../errors.ts";
import {
  completeBlockedLogin,
  lockoutFailure,
  type PreauthConfirmSuccess,
  preauthSetupScope,
  readPreauthSetupToken,
  redisMissing,
} from "../handler-steps.ts";
import { type MfaEmailSetupPayload, signMfaEmailSetupToken } from "../mfa-email-setup-token.ts";
import { recordFailedMfaVerifyAttempt } from "../mfa-verify-attempts.ts";
import { resolveSessionSeed } from "../resolve-session-seed.ts";
import { userMfaEmailEntity, userMfaEmailTable } from "../schema/user-mfa-email.ts";
import {
  MFA_SETUP_TOKEN_TTL_MINUTES,
  MFA_VERIFY_LOCKOUT_MINUTES,
  MFA_VERIFY_MAX_ATTEMPTS,
} from "../web/constants.ts";

export type EnableEmailStartPreauthOptions = {
  // Verifies the preauthSetupToken login issued: the challenge-token secret, as in enable-start-preauth.
  readonly challengeTokenSecret: string;
  // Signs the outgoing email setup token, which enable-confirm-preauth verifies.
  readonly setupTokenSecret: string;
  readonly issuer: string;
};

const executor = createEventStoreExecutor(userMfaEmailTable, userMfaEmailEntity, {
  entityName: "user-mfa-email",
});

const PREAUTH_TENANT_REASON =
  "reads the MFA enrollment of the tenant named in the signed login/setup token, not the guest dispatch tenant";

export function createEnableEmailStartPreauthHandler(opts: EnableEmailStartPreauthOptions) {
  return defineWriteHandler({
    name: "enable-email-start-preauth",
    returnsSecret: true,
    schema: z.object({ preauthSetupToken: z.string().min(1) }),
    access: { roles: ["anonymous"] },
    tenantlessAnonymous: true,
    rateLimit: { per: "ip+handler", limit: 10, windowSeconds: 60 },
    description:
      "Begins e-mail code enrollment for a user whose sign-in was blocked because the tenant requires two-factor authentication, mailing a code to the account address and returning a setup token for the confirm step; identity comes from the pre-auth token login issued.",
    agent: { expose: false },
    escapeHatch: {
      grants: ["systemIdentity", "unsafeRaw"],
      reason:
        PREAUTH_TENANT_REASON +
        "; the account address is read via ctx.dispatch.queryAs(SYSTEM, user:findForAuth) for the token's user",
    },
    handler: async (event, ctx) => {
      const { redis } = ctx.services;
      const token = await readPreauthSetupToken(
        redis,
        event.payload.preauthSetupToken,
        opts.challengeTokenSecret,
      );
      if (token === null) return invalidChallengeToken();
      const { userId, tenantId, claimId, signInMethod } = token;
      if (!redis) return redisMissing("enable-email-start-preauth requires ctx.services.redis");

      const { scopedDb, scopedUser } = preauthSetupScope(
        ctx.db.unsafeRawAllTenants(),
        userId,
        tenantId,
      );
      if ((await findActiveMfaFactor(scopedDb, scopedUser)) !== null) return mfaAlreadyEnabled();

      const target = await loadMfaMailTarget(ctx, userId, tenantId);
      if (target === null) return noEmailAddress();

      const issued = await mfaEmailEnrollCodes.issue(redis, userId);
      await sendMfaEmailCode(ctx, {
        email: target.email,
        code: issued.code,
        appName: opts.issuer,
        userLocale: target.locale,
        purpose: "setup",
      });
      const { token: setupToken } = signMfaEmailSetupToken(
        {
          userId,
          tenantId,
          requestId: issued.requestId,
          ...(claimId !== undefined && { claimId }),
          ...(signInMethod !== undefined && { signInMethod }),
        },
        MFA_SETUP_TOKEN_TTL_MINUTES,
        opts.setupTokenSecret,
      );
      return {
        isSuccess: true,
        data: { setupToken, maskedEmail: maskEmailAddress(target.email) },
      };
    },
  });
}

export type EmailPreauthConfirmResult = WriteFailure | PreauthConfirmSuccess;

// Called by enable-confirm-preauth.write.ts when its setupToken is an e-mail setup
// token (the framework's preauth-confirm route reaches only that one handler).
// Twin of its TOTP branch: a successful call completes the blocked login, so it
// mints the session the login never got.
export async function confirmEmailEnrollmentPreauth(
  ctx: HandlerContext,
  setup: MfaEmailSetupPayload,
  code: string,
): Promise<EmailPreauthConfirmResult> {
  const { userId, tenantId, requestId, signInMethod } = setup;
  const { redis } = ctx.services;
  if (!redis) {
    return redisMissing(
      "enable-confirm-preauth requires ctx.services.redis for the brute-force cap",
    );
  }

  const locked = await lockoutFailure(redis, userId);
  if (locked) return locked;

  const checked = await mfaEmailEnrollCodes.verify(redis, requestId, code);
  if (!checked.ok) {
    if (checked.reason === "expired") return emailCodeExpired();
    await recordFailedMfaVerifyAttempt(
      redis,
      userId,
      MFA_VERIFY_MAX_ATTEMPTS,
      MFA_VERIFY_LOCKOUT_MINUTES,
    );
    return invalidEmailCode();
  }
  if (checked.subject !== userId) return invalidEmailCode();

  const runner = ctx.db.unsafeRawAllTenants();
  const { scopedDb, scopedUser } = preauthSetupScope(runner, userId, tenantId);
  if ((await findActiveMfaFactor(scopedDb, scopedUser)) !== null) return mfaAlreadyEnabled();

  // Checked before the write so a restricted account or revoked membership
  // never ends up with a stored factor.
  const seed = await resolveSessionSeed(ctx, userId, tenantId);
  if (seed === null) return invalidChallengeToken();

  const created = await executor.create(
    { userId, enabledAt: Temporal.Now.instant(), lastUsedAt: null },
    scopedUser,
    scopedDb,
  );
  if (!created.isSuccess) return enrollmentFailure(created);

  return completeBlockedLogin(ctx, redis, runner, seed, signInMethod);
}
