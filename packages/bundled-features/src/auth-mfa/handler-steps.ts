// Steps the MFA handlers share. Raw cross-tenant access stays with the handler that declares the
// escapeHatch for it: the steps here take that runner as an argument.

import {
  createEventStoreExecutor,
  type DbRunner,
  type TenantDb,
} from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext, SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import {
  InternalError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Redis } from "ioredis";
import { revokeAllUserCredentials } from "../auth-foundation/index.ts";
import { credentialsChangedSince, mintAuthSession } from "../shared/index.ts";
import { UserQueries } from "../user/index.ts";
import { base32Encode } from "./base32.ts";
import { findUserMfaEmailRow, findUserMfaRow } from "./db/queries.ts";
import { sendMfaEmailCode } from "./email-code-mail.ts";
import { maskEmailAddress, mfaEmailDisableCodes, mfaEmailEnrollCodes } from "./email-factor.ts";
import {
  emailCodeExpired,
  enrollmentFailure,
  invalidEmailCode,
  mfaAlreadyEnabled,
  mfaOtherFactorActive,
  noEmailAddress,
  tooManyAttempts,
} from "./errors.ts";
import {
  type MfaPreauthSetupPayload,
  verifyMfaPreauthSetupToken,
} from "./mfa-preauth-setup-token.ts";
import { type MfaSetupPayload, signMfaSetupToken } from "./mfa-setup-token.ts";
import { clearMfaVerifyAttempts, getMfaVerifyLockoutState } from "./mfa-verify-attempts.ts";
import { buildOtpauthUri } from "./otpauth-uri.ts";
import { generateRecoveryCodes, hashRecoveryCodes } from "./recovery-codes.ts";
import type { SessionSeed } from "./resolve-session-seed.ts";
import { encodeRecoveryCodes, userMfaEntity, userMfaTable } from "./schema/user-mfa.ts";
import { generateTotpSecret } from "./totp.ts";
import { MFA_SETUP_TOKEN_TTL_MINUTES } from "./web/constants.ts";

const totpExecutor = createEventStoreExecutor(userMfaTable, userMfaEntity, {
  entityName: "user-mfa",
});

const MAILED_CODES = { setup: mfaEmailEnrollCodes, disable: mfaEmailDisableCodes };

type MailedCodePurpose = keyof typeof MAILED_CODES;

// Without Redis there is no attempt cap, no single-use burn and no replay protection, so every
// handler that needs one of them refuses instead of running unprotected.
export function redisMissing(message: string): WriteFailure {
  return writeFailure(new InternalError({ message }));
}

// The counter is per account and survives a reissued token, see mfa-verify-attempts.ts. Ask before
// checking a code, so a locked account cannot be guessed against.
export async function lockoutFailure(redis: Redis, userId: string): Promise<WriteFailure | null> {
  const state = await getMfaVerifyLockoutState(redis, userId);
  const msLeft = (state?.lockedUntil ?? 0) - Date.now();
  return msLeft > 0 ? tooManyAttempts(Math.ceil(msLeft / 1000)) : null;
}

// Null: the token login issued is invalid, expired, or older than the last credentials change.
export async function readPreauthSetupToken(
  redis: Redis | undefined,
  token: string,
  challengeTokenSecret: string,
): Promise<MfaPreauthSetupPayload | null> {
  const verified = verifyMfaPreauthSetupToken(token, challengeTokenSecret);
  if (!verified.ok) return null;
  const { payload, issuedAtMs } = verified;
  const outdated = await credentialsChangedSince(
    redis,
    payload.userId,
    issuedAtMs,
    payload.claimId,
  );
  return outdated ? null : payload;
}

// "system" mode: the guest identity's own tenant means nothing, only the token names the right one.
export function preauthSetupScope(
  runner: DbRunner,
  userId: string,
  tenantId: TenantId,
): { readonly scopedDb: TenantDb; readonly scopedUser: SessionUser } {
  const scopedDb = createTenantDb({
    db: runner,
    tenantId,
    mode: "system",
    reason: "pre-auth MFA setup has no session, the tenant comes from the verified setup token",
  });
  return { scopedDb, scopedUser: { id: userId, tenantId, roles: ["User"] } };
}

export async function totpEnrollmentBlocked(
  db: TenantDb,
  user: SessionUser,
): Promise<WriteFailure | null> {
  if (await findUserMfaRow(db, user)) return mfaAlreadyEnabled();
  return (await findUserMfaEmailRow(db, user)) ? mfaOtherFactorActive() : null;
}

// Stores nothing: the secret travels in the signed setup token until a confirm proves it.
export async function newTotpSetup(
  identity: Omit<MfaSetupPayload, "totpSecretBase32" | "recoveryCodeHashes">,
  accountLabel: string,
  opts: { readonly issuer: string; readonly setupTokenSecret: string },
) {
  const secret = generateTotpSecret();
  const totpSecret = base32Encode(secret);
  const recoveryCodes = generateRecoveryCodes();
  const recoveryCodeHashes = await hashRecoveryCodes(recoveryCodes);
  const { token: setupToken } = signMfaSetupToken(
    { ...identity, totpSecretBase32: totpSecret, recoveryCodeHashes },
    MFA_SETUP_TOKEN_TTL_MINUTES,
    opts.setupTokenSecret,
  );
  const otpauthUri = buildOtpauthUri({ issuer: opts.issuer, accountLabel, secret });
  // recoveryCodes in plaintext: the one and only time these are shown.
  return { totpSecret, setup: { setupToken, otpauthUri, recoveryCodes } };
}

export async function storeTotpFactor(
  db: TenantDb,
  user: SessionUser,
  setup: MfaSetupPayload,
): Promise<WriteFailure | null> {
  const result = await totpExecutor.create(
    {
      userId: user.id,
      totpSecret: setup.totpSecretBase32,
      recoveryCodes: encodeRecoveryCodes(setup.recoveryCodeHashes),
      enabledAt: Temporal.Now.instant(),
      lastUsedAt: null,
    },
    user,
    db,
  );
  return result.isSuccess ? null : enrollmentFailure(result);
}

export async function mailCodeToOwnAddress(
  ctx: HandlerContext,
  redis: Redis,
  user: SessionUser,
  purpose: MailedCodePurpose,
  appName: string,
) {
  const email = propertyOf(await ctx.dispatch.queryAs(user, UserQueries.me, {}), "email");
  if (typeof email !== "string" || !email.includes("@")) return noEmailAddress();

  const { requestId, code } = await MAILED_CODES[purpose].issue(redis, user.id);
  await sendMfaEmailCode(ctx, { email, code, appName, userLocale: user.locale, purpose });
  return {
    isSuccess: true as const,
    data: { requestId, maskedEmail: maskEmailAddress(email) },
  };
}

export async function mailedCodeFailure(
  redis: Redis,
  user: SessionUser,
  purpose: MailedCodePurpose,
  { requestId, code }: { readonly requestId: string; readonly code: string },
): Promise<WriteFailure | null> {
  const checked = await MAILED_CODES[purpose].verify(redis, requestId, code);
  if (!checked.ok) return checked.reason === "expired" ? emailCodeExpired() : invalidEmailCode();
  return checked.subject === user.id ? null : invalidEmailCode();
}

// After every change of the factor: whoever holds a stolen session or token of this account is
// signed out, the session that made the change keeps running.
export async function revokeOtherCredentials(
  ctx: HandlerContext,
  runner: DbRunner,
  user: SessionUser,
): Promise<void> {
  await revokeAllUserCredentials(ctx.registry, runner, user.id, {
    keepSessionId: user.sid,
    redis: ctx.services.redis,
    afterCommit: ctx.lifecycle.afterCommit,
  });
}

export type PreauthConfirmSuccess = {
  readonly isSuccess: true;
  readonly data: {
    readonly kind: "mfa-preauth-confirm-success";
    readonly session: SessionUser;
    readonly signInMethod?: SignInMethod;
  };
};

// Call only once the factor is stored: a rejected confirm must not sign the user out anywhere.
// No session to keep, this one is the first of the blocked login.
export async function completeBlockedLogin(
  ctx: HandlerContext,
  redis: Redis,
  runner: DbRunner,
  seed: SessionSeed,
  signInMethod: SignInMethod | undefined,
): Promise<PreauthConfirmSuccess> {
  await clearMfaVerifyAttempts(redis, seed.userId);
  const session = await mintAuthSession(ctx, seed);
  await revokeAllUserCredentials(ctx.registry, runner, seed.userId, {
    redis,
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
