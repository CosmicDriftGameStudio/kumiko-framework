import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { LOGIN_CODE_MAIL_VARIABLES, notificationCategoryTextsEn } from "../shared/index.ts";
import {
  mfaEmailCodeLocalizedTemplate,
  mfaEmailDisableCodeLocalizedTemplate,
  mfaEmailSetupCodeLocalizedTemplate,
} from "./email-code-mail.ts";

const CODE_MINUTES = 10;

export function registerMfaEmailNotifications(r: FeatureRegistrar<"auth-mfa">): void {
  r.translations({ keys: notificationCategoryTextsEn(["sign-in"]) });
  r.notification({
    name: "mfa-email-code",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: CODE_MINUTES,
    },
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailCodeLocalizedTemplate,
  });
  r.notification({
    name: "mfa-email-setup-code",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: CODE_MINUTES,
    },
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailSetupCodeLocalizedTemplate,
  });
  r.notification({
    name: "mfa-email-disable-code",
    catalog: {
      kind: "security",
      category: "sign-in",
      channels: { email: "on" },
      timeToLiveMinutes: CODE_MINUTES,
    },
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailDisableCodeLocalizedTemplate,
  });
}
