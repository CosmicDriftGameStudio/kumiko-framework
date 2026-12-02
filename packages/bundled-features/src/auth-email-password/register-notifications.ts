import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { LOGIN_CODE_MAIL_VARIABLES } from "../shared/index.ts";
import { loginCodeLocalizedTemplate } from "./login-code-mail.ts";
import {
  AUTH_MAIL_VARIABLES,
  authMailLocalizedTemplate,
  INVITE_MAIL_VARIABLES,
  passwordlessSignupActivationLocalizedTemplate,
} from "./mail-notifications.ts";
import { assertCodeLoginHasNoEmailMfaFactor } from "./validate-options.ts";

export function registerAuthNotifications(
  r: FeatureRegistrar<"auth-email-password">,
  codeLogin: boolean,
  passwordless: boolean,
): void {
  // Declared unconditionally: apps also issue the activation link from their
  // own flows (issueSignupActivation) without enabling the signup option.
  r.notification({
    name: "password-reset",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("passwordReset"),
  });
  r.notification({
    name: "initial-password",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("initialPassword"),
  });
  r.notification({
    name: "account-unlock",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("accountUnlock"),
  });
  r.notification({
    name: "email-verification",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailVerification"),
  });
  r.notification({
    name: "signup-activation",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: passwordless
      ? passwordlessSignupActivationLocalizedTemplate
      : authMailLocalizedTemplate("signupActivation"),
  });
  r.notification({
    name: "invite",
    variables: INVITE_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("invite"),
  });

  if (codeLogin) {
    r.bootCheck(({ features }) => assertCodeLoginHasNoEmailMfaFactor(features));
    r.notification({
      name: "login-code",
      variables: LOGIN_CODE_MAIL_VARIABLES,
      localizedTemplate: loginCodeLocalizedTemplate(),
    });
  }
}
