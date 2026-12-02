import type { HandlerContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type { Redis } from "ioredis";
import { verifyPassword } from "./password-hashing.ts";

// Re-authentication before a long-lived credential is created (access token, passkey): a stolen
// session alone must not be enough. Shared by personal-access-tokens and auth-passkey.

// Shape of auth-mfa's code verifier, kept structural so neither consumer imports auth-mfa.
// `method` says what the enrolled factor is: an "email" factor is confirmed by a mailed code, not typed from an app.
export type ReauthMfaVerifier = (
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
  code: string | undefined,
) => Promise<{
  readonly enrolled: boolean;
  readonly ok: boolean;
  readonly method?: "totp" | "email" | undefined;
}>;

export type ReauthInput = {
  readonly currentPassword?: string | undefined;
  readonly mfaCode?: string | undefined;
  readonly emailRequestId?: string | undefined;
  readonly emailCode?: string | undefined;
};

type ReauthUser = { readonly id: string; readonly tenantId: TenantId };
type ReauthAccount = { readonly passwordHash: string | null };

// What a caller offers for mailed codes: the guarded verifier of its own code purpose.
export type ReauthCodeVerifier = (
  redis: Redis,
  requestId: string,
  code: string,
) => Promise<{ readonly ok: true; readonly subject: string } | { readonly ok: false }>;

export type ReauthFailure = "password" | "mfa" | "code";

const NOT_ENROLLED = { enrolled: false, ok: false, method: undefined } as const;

// A mailed code confirms when the account has no password and no second factor (the mailbox is the
// only proof left), or when its second factor is the mail code itself.
export async function needsMailCode(
  ctx: HandlerContext,
  user: ReauthUser,
  account: ReauthAccount,
  mfaVerifier: ReauthMfaVerifier | undefined,
): Promise<boolean> {
  const mfa = mfaVerifier
    ? await mfaVerifier(ctx, user.id, user.tenantId, undefined)
    : NOT_ENROLLED;
  if (mfa.enrolled) return mfa.method === "email";
  return account.passwordHash === null;
}

async function passwordFailure(
  account: ReauthAccount,
  input: ReauthInput,
): Promise<ReauthFailure | null> {
  if (account.passwordHash === null) return null;
  const typed = input.currentPassword;
  return typed !== undefined && (await verifyPassword(account.passwordHash, typed))
    ? null
    : "password";
}

async function mailCodeFailure(
  ctx: HandlerContext,
  user: ReauthUser,
  input: ReauthInput,
  codes: ReauthCodeVerifier | undefined,
): Promise<ReauthFailure | null> {
  const redis = ctx.services.redis;
  if (!codes || !redis || input.emailRequestId === undefined || input.emailCode === undefined) {
    return "code";
  }
  const verified = await codes(redis, input.emailRequestId, input.emailCode);
  return verified.ok && verified.subject === user.id ? null : "code";
}

// Password if the account has one, the second-factor code if one is enrolled (the mailed code for
// an e-mail factor), and the mailed code when nothing else exists. Without `codes` a mailed code
// cannot be accepted, so such an account fails closed.
export async function reauthFailure(args: {
  readonly ctx: HandlerContext;
  readonly user: ReauthUser;
  readonly account: ReauthAccount;
  readonly input: ReauthInput;
  readonly mfaVerifier: ReauthMfaVerifier | undefined;
  readonly codes?: ReauthCodeVerifier | undefined;
}): Promise<ReauthFailure | null> {
  const { ctx, user, account, input, mfaVerifier, codes } = args;
  const wrongPassword = await passwordFailure(account, input);
  if (wrongPassword) return wrongPassword;
  const mfa = mfaVerifier
    ? await mfaVerifier(ctx, user.id, user.tenantId, input.mfaCode)
    : NOT_ENROLLED;
  if (mfa.enrolled && mfa.method !== "email" && !mfa.ok) return "mfa";
  const mailCodeIsTheProof = mfa.enrolled ? mfa.method === "email" : account.passwordHash === null;
  return mailCodeIsTheProof ? mailCodeFailure(ctx, user, input, codes) : null;
}
