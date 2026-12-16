import {
  createSystemUser,
  type HandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { decryptStoredPii, type ReauthMfaVerifier } from "../shared/index.ts";
import { UserQueries } from "../user/index.ts";

const MAIL_TARGET_DECRYPT_REASON = "pat-create-code-recipient";

export type PatAccountRow = {
  readonly emailVerified: boolean;
  readonly storedEmail: string | null;
  readonly locale: string | null;
};

type Caller = { readonly id: string; readonly tenantId: TenantId };

// The caller's own privileged fields; the calling handler declares the systemIdentity grant.
export async function loadPatAccountRow(
  ctx: HandlerContext,
  user: Caller,
): Promise<PatAccountRow | null> {
  const raw: unknown = await ctx.dispatch.queryAs(
    createSystemUser(user.tenantId),
    UserQueries.findForAuth,
    { id: user.id },
  );
  if (!isPlainObject(raw) || raw["isDeleted"] === true) return null;
  const { email, locale } = raw;
  return {
    emailVerified: raw["emailVerified"] === true,
    storedEmail: typeof email === "string" ? email : null,
    locale: typeof locale === "string" ? locale : null,
  };
}

export async function patCodeRecipient(me: PatAccountRow): Promise<string | null> {
  if (me.storedEmail === null) return null;
  const email = await decryptStoredPii(me.storedEmail, "email", MAIL_TARGET_DECRYPT_REASON);
  return email.includes("@") ? email : null;
}

export type PatSecondFactor = "none" | "app" | "email";

export async function secondFactorOf(
  mfaVerifier: ReauthMfaVerifier | undefined,
  ctx: HandlerContext,
  user: Caller,
): Promise<PatSecondFactor> {
  if (!mfaVerifier) return "none";
  const mfa = await mfaVerifier(ctx, user.id, user.tenantId, undefined);
  if (!mfa.enrolled) return "none";
  return mfa.method === "email" ? "email" : "app";
}
