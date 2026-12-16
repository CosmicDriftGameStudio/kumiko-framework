import {
  bootRuleError,
  type FeatureDefinition,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AUTH_MFA_EMAIL_FACTOR_START_HANDLER,
  AUTH_MFA_FEATURE,
} from "../auth-foundation/web/index.ts";
import { AUTH_EMAIL_PASSWORD_BOOT_RULES } from "./boot-rules.ts";
import type { SignupConsentOptions } from "./signup-consent.ts";
import { type LoginMethod, MIN_HMAC_SECRET_LENGTH } from "./web/constants.ts";

type SignedTokenFlowOptions = { readonly hmacSecret: string } | undefined;

// ≥32 chars, symmetric to the JWT_SECRET env check: a short HMAC secret
// makes reset/verify tokens forgeable — that's account takeover, so the
// factory fails fast instead of trusting the caller.
export function assertSignedTokenSecretsLongEnough(
  signedTokenFlows: Readonly<Record<string, SignedTokenFlowOptions>>,
): void {
  for (const [optionName, flow] of Object.entries(signedTokenFlows)) {
    if (flow && flow.hmacSecret.length < MIN_HMAC_SECRET_LENGTH) {
      throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.hmacSecretTooShort, {
        message: `[auth-email-password] ${optionName}.hmacSecret must be ≥${MIN_HMAC_SECRET_LENGTH} chars (HMAC-SHA256 token signing)`,
      });
    }
  }
}

export function assertLoginMethodsValid(methods: readonly LoginMethod[]): void {
  if (methods.length === 0 || new Set(methods).size !== methods.length) {
    throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.loginMethodsInvalid, {
      message: "[auth-email-password] loginMethods must be non-empty and contain no duplicates",
    });
  }
}

// A silent ignore would leave the dev believing reset or lockout protects an app that has no passwords.
export function assertPasswordlessHasNoPasswordOptions(
  methods: readonly LoginMethod[],
  passwordOnlyOptions: Readonly<Record<string, unknown>>,
): void {
  if (methods.includes("password")) return;
  for (const [optionName, value] of Object.entries(passwordOnlyOptions)) {
    if (value !== undefined) {
      throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.passwordlessWithPasswordOption, {
        message: `[auth-email-password] option "${optionName}" only applies to passwords, but loginMethods has no "password"`,
      });
    }
  }
}

// Code login proves the mailbox; the e-mail factor proves the same mailbox again, so together
// they would pass for two factors. The factor is detected by its handler because auth-mfa
// exposes no reader for its options.
export function assertCodeLoginHasNoEmailMfaFactor(features: readonly FeatureDefinition[]): void {
  const mfa = features.find((feature) => feature.name === AUTH_MFA_FEATURE);
  const emailFactorMounted =
    mfa !== undefined &&
    Object.keys(mfa.writeHandlers ?? {}).some(
      (name) => `${mfa.name}:write:${name}` === AUTH_MFA_EMAIL_FACTOR_START_HANDLER,
    );
  if (emailFactorMounted) {
    throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.codeLoginWithEmailFactor, {
      message:
        '[auth-email-password] loginMethods "code" cannot be combined with auth-mfa factors "email": both prove the same mailbox',
    });
  }
}

// The exchange route skips auth-mfa's boot check for the login link because the handler runs the
// checker itself; with no checker that exemption would be a way past the second factor.
export function assertLoginLinkHasMfaChecker(
  features: readonly FeatureDefinition[],
  hasMfaStatusChecker: boolean,
): void {
  const mfaMounted = features.some((feature) => feature.name === AUTH_MFA_FEATURE);
  if (mfaMounted && !hasMfaStatusChecker) {
    throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.loginLinkWithoutMfaChecker, {
      message:
        "[auth-email-password] loginLink next to auth-mfa needs an mfaStatusChecker, or the sign-in link would skip the second factor",
    });
  }
}

// A type that is unknown or sent without opt-in would make the checkbox promise something the app does not keep.
export function assertSignupConsentTypesRequireOptIn(
  consent: SignupConsentOptions,
  features: readonly FeatureDefinition[],
): void {
  const fail = (message: string): never => {
    throw bootRuleError(AUTH_EMAIL_PASSWORD_BOOT_RULES.signupConsentNotificationTypes, { message });
  };
  if (consent.notificationTypes.length === 0) {
    fail("[auth-email-password] signupConsent.notificationTypes must list at least one type");
  }
  const registered = new Map(
    features.flatMap((feature) =>
      Object.entries(feature.notifications ?? {}).map(
        ([name, notification]) => [qn(feature.name, QnTypes.notify, name), notification] as const,
      ),
    ),
  );
  for (const type of consent.notificationTypes) {
    const notification = registered.get(type);
    if (notification === undefined) {
      fail(
        `[auth-email-password] signupConsent.notificationTypes: "${type}" is not a registered notification (expected "feature:notify:name")`,
      );
    } else if (notification.requiresOptIn !== true) {
      fail(
        `[auth-email-password] signupConsent.notificationTypes: "${type}" does not declare requiresOptIn: true, so it would reach users who never ticked the box`,
      );
    } else if (notification.unsubscribe !== true) {
      fail(
        `[auth-email-password] signupConsent.notificationTypes: "${type}" does not declare unsubscribe: true, but the activation mail promises an unsubscribe link in every mail`,
      );
    }
  }
}
