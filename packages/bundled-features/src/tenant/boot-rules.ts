import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const TENANT_BOOT_RULES = {
  assignableRoleMissingFromScreens: {
    id: "tenant/assignable-role-missing-from-screens",
    summary: "Every assignable app role is present in the tenant screens' options.",
    fix: "Pass assignableAppRoles: collectAssignableAppRoles(appFeatures) to createTenantFeature.",
  },
  unusableMemberDirectoryRole: {
    id: "tenant/unusable-member-directory-role",
    summary: "Every additional member-directory role is a signed-in role the app uses.",
    fix: "Name roles that a handler or assignable role of the app declares, never anonymous or all.",
  },
} as const satisfies BootRuleTable;
