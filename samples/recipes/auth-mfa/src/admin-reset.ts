// Admin reset of a member's second factor, tenant-level tightening of the requirement and the
// audit log filtered by person and object. Mount order does not matter; all four are opt-in.

import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import {
  createAuthMfaFeature,
  MFA_ADMIN_RESET_SCREEN_ID,
} from "@cosmicdrift/kumiko-bundled-features/auth-mfa";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { i18nKey, type RowAction } from "@cosmicdrift/kumiko-framework/engine";

// The members list hands the row's userId to the reset form; the form shows the person's name,
// asks for the admin's own password and authenticator code and signs the person out.
export const RESET_MEMBER_MFA_ACTION: RowAction = {
  kind: "navigate",
  id: "reset-member-mfa",
  label: "Reset two-factor authentication",
  screen: `auth-mfa:screen:${MFA_ADMIN_RESET_SCREEN_ID}`,
  params: { map: { userId: "userId" } },
  visible: { field: "status", eq: "active" },
};

export const tenantWithResetAction = createTenantFeature({
  memberRowActions: [RESET_MEMBER_MFA_ACTION],
});

export function createMfaWithAdminReset(secrets: {
  readonly setupTokenSecret: string;
  readonly challengeTokenSecret: string;
}) {
  return createAuthMfaFeature({
    ...secrets,
    issuer: "Kumiko Sample",
    // Needs the delivery feature: the person gets a mail saying who reset the factor.
    adminReset: { appName: "Kumiko Sample" },
    // Tenant admins may set the requirement for their tenant, never weaker than what it inherits.
    tenantMayTightenRequiredPolicy: true,
  });
}

// The Object facet lists the bundled types plus the app's own aggregate types.
export const auditWithOwnObjectTypes = createAuditFeature({
  objectFacetOptions: [{ value: "invoice", label: i18nKey("sample.audit.object.invoice") }],
});
