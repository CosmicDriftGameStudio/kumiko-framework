import { bootRuleError, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import {
  AUTH_MFA_EMAIL_FACTOR_START_HANDLER,
  AUTH_MFA_FEATURE,
} from "../auth-foundation/web/index.ts";
import { AUTH_EMAIL_PASSWORD_BOOT_RULES } from "./boot-rules.ts";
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
