import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const AUTH_EMAIL_PASSWORD_BOOT_RULES = {
  hmacSecretTooShort: {
    id: "auth-email-password/hmac-secret-too-short",
    summary: "Each configured token hmacSecret is at least the minimum length.",
    fix: "Pass an hmacSecret of at least the minimum length.",
  },
  loginMethodsInvalid: {
    id: "auth-email-password/login-methods-invalid",
    summary: "loginMethods is not empty and lists each method once.",
    fix: "Pass at least one of the supported login methods, each only once.",
  },
  codeLoginWithEmailFactor: {
    id: "auth-email-password/code-login-with-email-factor",
    summary: 'loginMethods with "code" is not combined with the e-mail factor of auth-mfa.',
    fix: 'Drop "code" from loginMethods or "email" from the auth-mfa factors: both prove the same mailbox, so the code would count as two factors.',
  },
} as const satisfies BootRuleTable;
