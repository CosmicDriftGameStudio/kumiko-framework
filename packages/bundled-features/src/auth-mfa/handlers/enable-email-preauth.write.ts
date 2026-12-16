import { createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  defineWriteHandler,
  type HandlerContext,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { revokeAllUserCredentials } from "../../auth-foundation/index.ts";
import { credentialsChangedSince, mintAuthSession } from "../../shared/index.ts";
import { findActiveMfaFactor } from "../db/queries.ts";
import { sendMfaEmailCode } from "../email-code-mail.ts";
import { loadMfaMailTarget, maskEmailAddress, mfaEmailEnrollCodes } from "../email-factor.ts";
import {
  emailCodeExpired,
  invalidChallengeToken,
  invalidEmailCode,
  mfaAlreadyEnabled,
  noEmailAddress,
  tooManyAttempts,
} from "../errors.ts";
import { type MfaEmailSetupPayload, signMfaEmailSetupToken } from "../mfa-email-setup-token.ts";
import { verifyMfaPreauthSetupToken } from "../mfa-preauth-setup-token.ts";
import {
  clearMfaVerifyAttempts,
  getMfaVerifyLockoutState,
  recordFailedMfaVerifyAttempt,
} from "../mfa-verify-attempts.ts";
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
      const verified = verifyMfaPreauthSetupToken(
        event.payload.preauthSetupToken,
        opts.challengeTokenSecret,
      );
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
      if (!ctx.services.redis) {
        return writeFailure(
          new InternalError({ message: "enable-email-start-preauth requires ctx.services.redis" }),
        );
      }

      const scopedDb = createTenantDb({
        db: ctx.db.unsafeRawAllTenants(),
        tenantId,
        mode: "system",
        reason: "pre-auth MFA setup has no session, the tenant comes from the verified setup token",
      });
      const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
      if ((await findActiveMfaFactor(scopedDb, scopedUser)) !== null) return mfaAlreadyEnabled();

      const target = await loadMfaMailTarget(ctx, userId, tenantId);
      if (target === null) return noEmailAddress();

      const issued = await mfaEmailEnrollCodes.issue(ctx.services.redis, userId);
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

export type EmailPreauthConfirmResult =
  | WriteFailure
  | {
      readonly isSuccess: true;
      readonly data: {
        readonly kind: "mfa-preauth-confirm-success";
        readonly session: SessionUser;
        readonly signInMethod?: SignInMethod;
      };
    };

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
  if (!ctx.services.redis) {
    return writeFailure(
      new InternalError({
        message: "enable-confirm-preauth requires ctx.services.redis for the brute-force cap",
      }),
    );
  }

  const state = await getMfaVerifyLockoutState(ctx.services.redis, userId);
  if (state?.lockedUntil !== null && state?.lockedUntil !== undefined) {
    const now = Date.now();
    if (state.lockedUntil > now) {
      return tooManyAttempts(Math.max(1, Math.ceil((state.lockedUntil - now) / 1000)));
    }
  }

  const checked = await mfaEmailEnrollCodes.verify(ctx.services.redis, requestId, code);
  if (!checked.ok) {
    if (checked.reason === "expired") return emailCodeExpired();
    await recordFailedMfaVerifyAttempt(
      ctx.services.redis,
      userId,
      MFA_VERIFY_MAX_ATTEMPTS,
      MFA_VERIFY_LOCKOUT_MINUTES,
    );
    return invalidEmailCode();
  }
  if (checked.subject !== userId) return invalidEmailCode();

  const scopedDb = createTenantDb({
    db: ctx.db.unsafeRawAllTenants(),
    tenantId,
    mode: "system",
    reason: "pre-auth MFA setup has no session, the tenant comes from the verified setup token",
  });
  const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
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
  if (!created.isSuccess) return created;

  await clearMfaVerifyAttempts(ctx.services.redis, userId);
  const session = await mintAuthSession(ctx, seed);
  await revokeAllUserCredentials(ctx.registry, ctx.db.unsafeRawAllTenants(), userId, {
    redis: ctx.services.redis,
    afterCommit: ctx.lifecycle.afterCommit,
  });

  return {
    isSuccess: true,
    data: {
      kind: "mfa-preauth-confirm-success",
      session,
      ...(signInMethod !== undefined && { signInMethod }),
    },
  };
}
