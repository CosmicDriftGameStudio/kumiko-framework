import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  access,
  declareEscapeHatch,
  type HandlerContext,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  effectivePolicy,
  isMfaRequiredPolicy,
  type MfaRequiredPolicy,
  mfaRequiredConfigHandle,
  mfaRequiredConfigKey,
} from "./config.ts";
import { findUserMfaRow } from "./db/queries.ts";
import { signMfaChallengeToken } from "./mfa-challenge-token.ts";
import { signMfaPreauthSetupToken } from "./mfa-preauth-setup-token.ts";
import {
  MFA_CHALLENGE_TOKEN_TTL_MINUTES,
  MFA_PREAUTH_SETUP_TOKEN_TTL_MINUTES,
} from "./web/constants.ts";

export type MfaStatusCheckResult =
  | { readonly required: false }
  | { readonly required: true; readonly challengeToken: string }
  // Enforcement policy demands MFA for this user, but they haven't enrolled
  // yet. Distinct from `required: true` (which means "enrolled, prove it
  // now") — see config.ts's ponytail note on why this hard-blocks login
  // with no in-band recovery until PR3's enrollment-during-login UI ships.
  | { readonly setupRequired: true; readonly preauthSetupToken: string };

// Consumed by auth-email-password's login.write.ts via `mfaStatusChecker`
// (a generic callback type declared THERE, not here — auth-email-password
// must not import auth-mfa's config, only the shape).
export type MfaStatusChecker = (
  ctx: HandlerContext,
  userId: string,
  tenantId: TenantId,
  // Merged global+tenant roles — needed to evaluate the "admins" and "systemAdmins"
  // policies. Must be the MERGED set (see login.write.ts caller): a
  // SystemAdmin whose admin-ness lives only in global roles would be
  // missed if the caller passed tenant-membership roles alone.
  roles: readonly string[],
) => Promise<MfaStatusCheckResult>;

export function createMfaStatusChecker(opts: {
  readonly challengeTokenSecret: string;
  readonly requiredPolicy?: MfaRequiredPolicy;
  // Tenant rows are then written by tenant admins within the inherited floor, so a floor raised
  // later wins; without it only operators write tenant rows and may deliberately relax.
  readonly tenantMayTighten?: boolean;
}): MfaStatusChecker {
  return async (ctx, userId, tenantId, roles) => {
    declareEscapeHatch({
      reason:
        "reads the MFA enrollment of the tenant named in the signed login/setup token, not the guest dispatch tenant, on the caller's handler context; the calling handler declares its own escapeHatch",
      grants: ["unsafeRaw"],
    });
    const scopedDb = createTenantDb({
      db: ctx.db.unsafeRawAllTenants(),
      tenantId,
      mode: "system",
      reason:
        "login/setup token names the tenant to check, the guest dispatch tenant is meaningless",
    });
    const scopedUser: SessionUser = { id: userId, tenantId, roles: ["User"] };
    const row = await findUserMfaRow(scopedDb, scopedUser);

    if (row) {
      // Enrolled — always enforce regardless of policy. The user opted in
      // themselves; policy only governs whether enrollment is MANDATORY
      // for those who haven't.
      const { token } = signMfaChallengeToken(
        { userId, tenantId },
        MFA_CHALLENGE_TOKEN_TTL_MINUTES,
        opts.challengeTokenSecret,
      );
      return { required: true, challengeToken: token };
    }

    // ctx.config is bound to the CALLING user's tenant (the anonymous
    // identity's tenant for login) — wrong tenant here. ctx.services.configResolver takes tenantId
    // explicitly, which is what a pre-session check against the LOGGING-IN
    // user's tenant needs.
    const cascade = await ctx.services.configResolver?.getCascade(
      mfaRequiredConfigHandle.name,
      mfaRequiredConfigKey(opts.requiredPolicy),
      tenantId,
      userId,
      scopedDb,
    );
    const policy: MfaRequiredPolicy =
      cascade === undefined
        ? "optional"
        : opts.tenantMayTighten
          ? effectivePolicy(cascade)
          : isMfaRequiredPolicy(cascade.value)
            ? cascade.value
            : "optional";
    if (policy === "optional") return { required: false };
    const buildSetupToken = (): string =>
      signMfaPreauthSetupToken(
        { userId, tenantId },
        MFA_PREAUTH_SETUP_TOKEN_TTL_MINUTES,
        opts.challengeTokenSecret,
      ).token;
    if (policy === "all") return { setupRequired: true, preauthSetupToken: buildSetupToken() };
    const isEnforced =
      policy === "systemAdmins"
        ? roles.includes(ROLES.SystemAdmin)
        : roles.some((role) => access.admin.includes(role));
    return isEnforced
      ? { setupRequired: true, preauthSetupToken: buildSetupToken() }
      : { required: false };
  };
}
