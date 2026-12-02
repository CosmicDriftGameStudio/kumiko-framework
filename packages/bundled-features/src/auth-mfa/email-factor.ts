import {
  createSystemUser,
  type HandlerContext,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { Redis } from "ioredis";
import { createEmailLoginCodeStore, decryptStoredPii } from "../shared/index.ts";
import { UserQueries } from "../user/index.ts";
import { MFA_EMAIL_RESEND_COOLDOWN_SECONDS } from "./web/constants.ts";

export const mfaEmailEnrollCodes = createEmailLoginCodeStore({ purpose: "mfa-email-enroll" });
export const mfaEmailChallengeCodes = createEmailLoginCodeStore({
  purpose: "mfa-email-challenge",
});
export const mfaEmailDisableCodes = createEmailLoginCodeStore({ purpose: "mfa-email-disable" });

// "jane.doe@example.com" -> "j•••@example.com"; a fixed-length mask does not leak the local part's length.
export function maskEmailAddress(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email.slice(0, 1)}•••${email.slice(at)}`;
}

export type MfaMailTarget = { readonly email: string; readonly locale: string | null };

const MAIL_TARGET_DECRYPT_REASON = "mfa-email-code-recipient";

// Resolves the account address of a user named by a signed token (no session
// to read `user:me` with). The caller's escapeHatch must grant systemIdentity.
export async function loadMfaMailTarget(
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
): Promise<MfaMailTarget | null> {
  const raw: unknown = await ctx.dispatch.queryAs(
    createSystemUser(tenantId),
    UserQueries.findForAuth,
    { id: userId },
  );
  if (!isPlainObject(raw)) return null;
  const stored = raw["email"];
  if (typeof stored !== "string" || raw["isDeleted"] === true) return null;
  const email = await decryptStoredPii(stored, "email", MAIL_TARGET_DECRYPT_REASON);
  if (!email.includes("@")) return null;
  const locale = raw["locale"];
  return { email, locale: typeof locale === "string" ? locale : null };
}

const RESEND_COOLDOWN_KEY_PREFIX = "kumiko:auth:mfa-email-resend:";

// True when the caller may send; false while the cooldown of the last send runs.
export async function claimResendSlot(redis: Redis, userId: string): Promise<boolean> {
  const set = await redis.set(
    `${RESEND_COOLDOWN_KEY_PREFIX}${userId}`,
    "1",
    "EX",
    MFA_EMAIL_RESEND_COOLDOWN_SECONDS,
    "NX",
  );
  return set === "OK";
}
