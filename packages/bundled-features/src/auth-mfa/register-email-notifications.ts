import type { FeatureRegistrar } from "@cosmicdrift/kumiko-framework/engine";
import { LOGIN_CODE_MAIL_VARIABLES } from "../shared/index.ts";
import {
  mfaEmailCodeLocalizedTemplate,
  mfaEmailDisableCodeLocalizedTemplate,
  mfaEmailSetupCodeLocalizedTemplate,
} from "./email-code-mail.ts";

export function registerMfaEmailNotifications(r: FeatureRegistrar<"auth-mfa">): void {
  r.notification({
    name: "mfa-email-code",
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailCodeLocalizedTemplate,
  });
  r.notification({
    name: "mfa-email-setup-code",
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailSetupCodeLocalizedTemplate,
  });
  r.notification({
    name: "mfa-email-disable-code",
    variables: LOGIN_CODE_MAIL_VARIABLES,
    localizedTemplate: mfaEmailDisableCodeLocalizedTemplate,
  });
}
