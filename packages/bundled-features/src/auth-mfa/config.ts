// Tenant-scoped enforcement policy: does a user need MFA to log in even if
// they haven't opted in themselves? Default "optional" means the feature
// is fully opt-in (existing tenants/users unaffected — no migration step).
//
// Every non-optional policy blocks login for an unenrolled matching user until
// they finish the pre-auth enrollment step (mfa-status-checker.ts setupRequired).
import {
  access,
  type ConfigCascade,
  type ConfigKeyHandle,
  ConfigScopes,
  type ConfigValidateFn,
  type ConfigValueSource,
  createTenantConfig,
} from "@cosmicdrift/kumiko-framework/engine";
import { ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";

export const MFA_REQUIRED_POLICIES = ["optional", "systemAdmins", "admins", "all"] as const;
export type MfaRequiredPolicy = (typeof MFA_REQUIRED_POLICIES)[number];

export const mfaRequiredConfigHandle: ConfigKeyHandle<"select"> = {
  name: "auth-mfa:config:required",
  type: "select",
};

export const MFA_REQUIRED_CONFIG_I18N = {
  title: "auth-mfa.config.required",
  description: "auth-mfa.config.required.description",
  onlyTighten: "auth-mfa.errors.policyOnlyTighten",
} as const;

const POLICY_STRICTNESS: Readonly<Record<MfaRequiredPolicy, number>> = {
  optional: 0,
  systemAdmins: 1,
  admins: 2,
  all: 3,
};

export function isMfaRequiredPolicy(value: unknown): value is MfaRequiredPolicy {
  return isOneOf(MFA_REQUIRED_POLICIES, value);
}

export function isPolicyNotWeaker(candidate: MfaRequiredPolicy, floor: MfaRequiredPolicy): boolean {
  return POLICY_STRICTNESS[candidate] >= POLICY_STRICTNESS[floor];
}

const TENANT_LEVEL_SOURCES: ReadonlySet<ConfigValueSource> = new Set<ConfigValueSource>([
  "tenant-row",
  "user-row",
]);

function inheritedPolicy({ levels }: ConfigCascade): MfaRequiredPolicy {
  const inherited = levels.find(
    (level) => level.hasValue && !TENANT_LEVEL_SOURCES.has(level.source),
  )?.value;
  return isMfaRequiredPolicy(inherited) ? inherited : "optional";
}

// A tenant row never relaxes what the tenant inherits: a system value raised after the tenant
// row was written still applies.
export function effectivePolicy(cascade: ConfigCascade): MfaRequiredPolicy {
  const floor = inheritedPolicy(cascade);
  const own = isMfaRequiredPolicy(cascade.value) ? cascade.value : "optional";
  return isPolicyNotWeaker(own, floor) ? own : floor;
}

type TightenValidateContext = Pick<
  Parameters<ConfigValidateFn<"select">>[1],
  "scope" | "readCascade"
>;

// The floor is what the tenant inherits without a row of its own: the first level above
// the tenant's that holds a value. System-scope writes are operator decisions, not limited.
export async function onlyTightenPolicy(
  value: Parameters<ConfigValidateFn<"select">>[0],
  { scope, readCascade }: TightenValidateContext,
): Promise<void> {
  if (scope === ConfigScopes.system) return;
  const floor = inheritedPolicy(await readCascade(mfaRequiredConfigHandle.name));
  if (isMfaRequiredPolicy(value) && isPolicyNotWeaker(value, floor)) return;
  throw new ValidationError({
    fields: [
      {
        path: "value",
        code: "policy_weaker_than_inherited",
        i18nKey: MFA_REQUIRED_CONFIG_I18N.onlyTighten,
        params: {},
      },
    ],
  });
}

// Write access is machine-only by default: a TenantAdmin must not be able to relax the
// policy back to "optional". The app-wide default comes from
// `createAuthMfaFeature({ requiredPolicy })`, per-tenant overrides are set by
// system writes (a `seeds.run` function, jobs, SystemAdmin tooling).
// With `tenantMayTighten` admins may write the tenant row too, but only to a value at least
// as strict as the one they inherit, and the key appears in the tenant settings.
// That makes the tenant row the admins' own: a value an operator wrote into it is no floor, an admin
// can lower it to the inherited level (system row or app default) or reset it. An operator who needs
// a floor sets it through the app default or the system row.
export function mfaRequiredConfigKey(
  defaultPolicy: MfaRequiredPolicy = "optional",
  tenantMayTighten = false,
) {
  return createTenantConfig("select", {
    default: defaultPolicy,
    options: [...MFA_REQUIRED_POLICIES],
    write: tenantMayTighten ? access.withSystem(access.admin) : access.system,
    ...(tenantMayTighten && {
      validate: onlyTightenPolicy,
      mask: {
        title: MFA_REQUIRED_CONFIG_I18N.title,
        description: MFA_REQUIRED_CONFIG_I18N.description,
        icon: "shield-check" as const,
        order: 20,
      },
    }),
  });
}
