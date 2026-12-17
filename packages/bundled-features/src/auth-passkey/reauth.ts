import {
  createSystemUser,
  type HandlerContext,
  parseTenantId,
  TENANT_MEMBERSHIPS_QUERY,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import {
  decryptStoredPii,
  needsMailCode,
  type ReauthInput,
  reauthFailure,
} from "../shared/index.ts";
import { UserQueries } from "../user/index.ts";
import type { AuthPasskeyFeatureOptions, PasskeyMfaVerifier } from "./config.ts";
import { verifyPasskeyConfirmCode } from "./confirm-code.ts";
import { passkeyCodeInvalid, passkeyEmailNotVerified, passkeyReauthRequired } from "./errors.ts";
import { sendPasskeyAddedMail } from "./passkey-added-mail.ts";

const MAIL_TARGET_DECRYPT_REASON = "passkey-mail-recipient";

export type ReauthRow = {
  readonly passwordHash: string | null;
  readonly emailVerified: boolean;
  readonly storedEmail: string | null;
  readonly locale: string | null;
  readonly timezone: string | null;
};

function readReauthRow(raw: unknown): ReauthRow | null {
  if (!isPlainObject(raw) || raw["isDeleted"] === true) return null;
  const { passwordHash, email, locale, timezone } = raw;
  return {
    passwordHash: typeof passwordHash === "string" ? passwordHash : null,
    emailVerified: raw["emailVerified"] === true,
    storedEmail: typeof email === "string" ? email : null,
    locale: typeof locale === "string" ? locale : null,
    timezone: typeof timezone === "string" ? timezone : null,
  };
}

type Caller = { readonly id: string; readonly tenantId: TenantId };

// The caller's own privileged fields; the calling handler declares the systemIdentity grant.
export async function loadReauthRow(ctx: HandlerContext, user: Caller): Promise<ReauthRow | null> {
  return readReauthRow(
    await ctx.dispatch.queryAs(createSystemUser(user.tenantId), UserQueries.findForAuth, {
      id: user.id,
    }),
  );
}

export async function recipientAddress(me: ReauthRow): Promise<string | null> {
  if (me.storedEmail === null) return null;
  const email = await decryptStoredPii(me.storedEmail, "email", MAIL_TARGET_DECRYPT_REASON);
  return email.includes("@") ? email : null;
}

export async function notifyPasskeyAdded(
  ctx: HandlerContext,
  me: ReauthRow,
  passkeyName: string,
): Promise<void> {
  const email = await recipientAddress(me);
  if (email === null) return;
  await sendPasskeyAddedMail(ctx, {
    email,
    passkeyName,
    userLocale: me.locale,
    timeZone: me.timezone ?? ctx.tz.tenant,
    hasPassword: me.passwordHash !== null,
  });
}

const membershipTenantsSchema = z.array(z.object({ tenantId: z.string() }));

// MFA enrollments are per tenant, but a passkey signs in without a second factor to whichever tenant
// the user was last active in. A factor enrolled in any tenant of the user therefore has to confirm
// adding a passkey, not only the one in the caller's session tenant. The code is checked against ONE
// tenant (the caller's own if enrolled, else the first enrolled one in tenant-id order): trying it
// everywhere would multiply the guess chance by the tenant count and spend attempts in foreign tenants.
function acrossTenants(verify: PasskeyMfaVerifier): PasskeyMfaVerifier {
  return async (ctx, userId, tenantId, code) => {
    const own = await verify(ctx, userId, tenantId, undefined);
    let chosenTenantId: TenantId | undefined = own.enrolled ? tenantId : undefined;
    let chosen = own;
    if (!own.enrolled) {
      const memberships = membershipTenantsSchema.safeParse(
        await ctx.dispatch.queryAs(createSystemUser(tenantId), TENANT_MEMBERSHIPS_QUERY, {
          userId,
        }),
      );
      if (!memberships.success) {
        throw new Error("auth-passkey: the membership list of the user has an unexpected shape");
      }
      const otherTenantIds = memberships.data
        .map((membership) => membership.tenantId)
        .filter((id) => id !== tenantId)
        .sort(compareByCodepoint);
      for (const id of otherTenantIds) {
        const otherTenantId = parseTenantId(id);
        if (otherTenantId === null) {
          throw new Error("auth-passkey: a membership of the user names an invalid tenant id");
        }
        const probe = await verify(ctx, userId, otherTenantId, undefined);
        if (probe.enrolled) {
          chosenTenantId = otherTenantId;
          chosen = probe;
          break;
        }
      }
    }
    if (chosenTenantId === undefined || code === undefined) return chosen;
    return verify(ctx, userId, chosenTenantId, code);
  };
}

export function reauthMfaVerifier(
  config: AuthPasskeyFeatureOptions,
): PasskeyMfaVerifier | undefined {
  return config.mfaVerifier ? acrossTenants(config.mfaVerifier) : undefined;
}

export type Reauth = ReauthInput;

type ReauthError = ReturnType<
  typeof passkeyReauthRequired | typeof passkeyEmailNotVerified | typeof passkeyCodeInvalid
>;

// Whether this account confirms with a code mailed to its address.
export function confirmsByMailCode(
  config: AuthPasskeyFeatureOptions,
  ctx: HandlerContext,
  user: Caller,
  me: ReauthRow,
): Promise<boolean> {
  return needsMailCode(ctx, user, me, reauthMfaVerifier(config));
}

// Confirmation, shared with personal-access-tokens: password if the account has one, the second
// factor if enrolled (the mailed code for an e-mail factor), the mailed code if nothing else exists.
export async function checkReauth(
  config: AuthPasskeyFeatureOptions,
  ctx: HandlerContext,
  user: Caller,
  me: ReauthRow,
  reauth: Reauth,
): Promise<ReauthError | null> {
  if (!me.emailVerified) return passkeyEmailNotVerified();
  const failure = await reauthFailure({
    ctx,
    user,
    account: me,
    input: reauth,
    mfaVerifier: reauthMfaVerifier(config),
    codes: verifyPasskeyConfirmCode,
  });
  if (failure === null) return null;
  return failure === "code" ? passkeyCodeInvalid() : passkeyReauthRequired();
}
