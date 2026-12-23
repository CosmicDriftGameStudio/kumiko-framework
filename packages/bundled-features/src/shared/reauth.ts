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

// A mailed code confirms when the account has no password and no second factor (the mailbox is the
// only proof left), or when its second factor is the mail code itself.
export async function needsMailCode(
  ctx: HandlerContext,
  user: ReauthUser,
  account: ReauthAccount,
  mfaVerifier: ReauthMfaVerifier | undefined,
): Promise<boolean> {
  const mfa = await mfaVerifier?.(ctx, user.id, user.tenantId, undefined);
  return mfa?.enrolled ? mfa.method === "email" : account.passwordHash === null;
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
  const { passwordHash } = account;
  if (passwordHash !== null) {
    const typed = input.currentPassword;
    if (typed === undefined || !(await verifyPassword(passwordHash, typed))) return "password";
  }

  const mfa = await mfaVerifier?.(ctx, user.id, user.tenantId, input.mfaCode);
  if (mfa?.enrolled && mfa.method !== "email" && !mfa.ok) return "mfa";
  const mailCodeIsTheProof = mfa?.enrolled ? mfa.method === "email" : passwordHash === null;
  if (!mailCodeIsTheProof) return null;

  const { redis } = ctx.services;
  if (!codes || !redis || input.emailRequestId === undefined || input.emailCode === undefined) {
    return "code";
  }
  const verified = await codes(redis, input.emailRequestId, input.emailCode);
  return verified.ok && verified.subject === user.id ? null : "code";
}
