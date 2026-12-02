import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const AUTH_PASSKEY_BOOT_RULES = {
  mfaVerifierMissing: {
    id: "auth-passkey/mfa-verifier-missing",
    summary: "With auth-mfa mounted, adding a passkey re-checks the second factor.",
    fix: "Pass mfaVerifier: mfaVerifierFromFeature(authMfaFeature) to createAuthPasskeyFeature.",
  },
} as const satisfies BootRuleTable;
