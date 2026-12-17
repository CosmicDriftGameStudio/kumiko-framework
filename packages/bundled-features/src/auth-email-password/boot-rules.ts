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
  passwordlessWithPasswordOption: {
    id: "auth-email-password/passwordless-with-password-option",
    summary:
      'loginMethods without "password" is not combined with options that only apply to passwords (passwordReset, accountLockout, accountUnlock).',
    fix: 'Drop the password-only option, or add "password" to loginMethods.',
  },
  codeLoginWithEmailFactor: {
    id: "auth-email-password/code-login-with-email-factor",
    summary: 'loginMethods with "code" is not combined with the e-mail factor of auth-mfa.',
    fix: 'Drop "code" from loginMethods or "email" from the auth-mfa factors: both prove the same mailbox, so the code would count as two factors.',
  },
  loginLinkWithoutMfaChecker: {
    id: "auth-email-password/login-link-without-mfa-checker",
    summary: "The loginLink option next to auth-mfa comes with an mfaStatusChecker.",
    fix: "Pass mfaStatusChecker (mfaStatusCheckerFromFeature()) to createAuthEmailPasswordFeature: the sign-in link is exempt from the MFA exchange check only because it runs that checker itself; without it, the mailbox alone would sign in past the second factor.",
  },
  signupConsentNotificationTypes: {
    id: "auth-email-password/signup-consent-notification-types",
    summary:
      "signupConsent.notificationTypes is not empty and lists only registered notification types that require an opt-in and carry an unsubscribe link.",
    fix: 'List the qualified names ("feature:notify:name") of notifications declared with requiresOptIn: true and unsubscribe: true; without requiresOptIn the mail would go to everyone, not only to those who ticked the box, and without unsubscribe the promised "unsubscribe in every mail" link would be missing.',
  },
} as const satisfies BootRuleTable;
