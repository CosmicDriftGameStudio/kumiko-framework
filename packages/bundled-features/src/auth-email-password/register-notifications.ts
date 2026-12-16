import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { LOGIN_CODE_MAIL_VARIABLES } from "../shared/index.ts";
import { loginCodeLocalizedTemplate } from "./login-code-mail.ts";
import {
  AUTH_MAIL_VARIABLES,
  authMailLocalizedTemplate,
  INVITE_MAIL_VARIABLES,
  NOTICE_MAIL_VARIABLES,
  passwordlessSignupActivationLocalizedTemplate,
  SIGNUP_ACTIVATION_MAIL_VARIABLES,
} from "./mail-notifications.ts";

export function registerAuthNotifications(
  r: FeatureRegistrar<"auth-email-password">,
  codeLogin: boolean,
  passwordless: boolean,
  loginLink = false,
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
    name: "email-change",
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailChange"),
  });
  r.notification({
    name: "email-changed",
    variables: NOTICE_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailChanged"),
  });
  r.notification({
    name: "signup-activation",
    variables: SIGNUP_ACTIVATION_MAIL_VARIABLES,
    localizedTemplate: passwordless
      ? passwordlessSignupActivationLocalizedTemplate
      : authMailLocalizedTemplate("signupActivation"),
  });
  r.notification({
    name: "invite",
    variables: INVITE_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("invite"),
  });

  if (loginLink) {
    r.notification({
      name: "login-link",
      variables: AUTH_MAIL_VARIABLES,
      localizedTemplate: authMailLocalizedTemplate("loginLink"),
    });
  }

  if (codeLogin) {
    r.notification({
      name: "login-code",
      variables: LOGIN_CODE_MAIL_VARIABLES,
      localizedTemplate: loginCodeLocalizedTemplate(),
    });
  }
}
