import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { LOGIN_CODE_MAIL_VARIABLES, notificationCategoryTextsEn } from "../shared/index.ts";
import { loginCodeLocalizedTemplate } from "./login-code-mail.ts";
import {
  AUTH_MAIL_VARIABLES,
  authMailLocalizedTemplate,
  INVITE_MAIL_VARIABLES,
  NOTICE_MAIL_VARIABLES,
  passwordlessSignupActivationLocalizedTemplate,
  SIGNUP_ACTIVATION_MAIL_VARIABLES,
  UNLOCK_MAIL_VARIABLES,
} from "./mail-notifications.ts";

const LOGIN_CODE_MINUTES = 10;
const LINK_MINUTES = 60;
const THREE_DAYS_MINUTES = 3 * 24 * 60;
const ONE_WEEK_MINUTES = 7 * 24 * 60;

export function registerAuthNotifications(
  r: FeatureRegistrar<"auth-email-password">,
  codeLogin: boolean,
  passwordless: boolean,
  loginLink = false,
): void {
  r.translations({ keys: notificationCategoryTextsEn(["sign-in", "account-access"]) });
  // Declared unconditionally: apps also issue the activation link from their
  // own flows (issueSignupActivation) without enabling the signup option.
  r.notification({
    name: "password-reset",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: LINK_MINUTES,
    },
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("passwordReset"),
  });
  r.notification({
    name: "initial-password",
    catalog: {
      kind: "security",
      category: "account-access",
      channels: { email: "on" },
      timeToLiveMinutes: ONE_WEEK_MINUTES,
    },
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("initialPassword"),
  });
  r.notification({
    name: "account-unlock",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: LINK_MINUTES,
    },
    variables: UNLOCK_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("accountUnlock"),
  });
  r.notification({
    name: "email-verification",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: LINK_MINUTES,
    },
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailVerification"),
  });
  r.notification({
    name: "email-change",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: LINK_MINUTES,
    },
    variables: AUTH_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailChange"),
  });
  r.notification({
    name: "email-changed",
    catalog: {
      kind: "security",
      category: "account-access",
      channels: { email: "on" },
      timeToLiveMinutes: THREE_DAYS_MINUTES,
    },
    variables: NOTICE_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("emailChanged"),
  });
  r.notification({
    name: "signup-activation",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: LINK_MINUTES,
    },
    variables: SIGNUP_ACTIVATION_MAIL_VARIABLES,
    localizedTemplate: passwordless
      ? passwordlessSignupActivationLocalizedTemplate
      : authMailLocalizedTemplate("signupActivation"),
  });
  r.notification({
    name: "invite",
    catalog: {
      kind: "security",
      category: "account-access",
      channels: { email: "on" },
      timeToLiveMinutes: ONE_WEEK_MINUTES,
    },
    variables: INVITE_MAIL_VARIABLES,
    localizedTemplate: authMailLocalizedTemplate("invite"),
  });

  if (loginLink) {
    r.notification({
      name: "login-link",
      catalog: {
        kind: "security",
        category: "sign-in",
        channels: { email: "on" },
        timeToLiveMinutes: LINK_MINUTES,
      },
      variables: AUTH_MAIL_VARIABLES,
      localizedTemplate: authMailLocalizedTemplate("loginLink"),
    });
  }

  if (codeLogin) {
    r.notification({
      name: "login-code",
      catalog: {
        kind: "security",
        category: "sign-in",
        channels: { email: "on" },
        timeToLiveMinutes: LOGIN_CODE_MINUTES,
      },
      variables: LOGIN_CODE_MAIL_VARIABLES,
      localizedTemplate: loginCodeLocalizedTemplate(),
    });
  }
}
