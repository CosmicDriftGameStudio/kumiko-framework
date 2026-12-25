import { type ActionFormScreenDefinition, i18nKey } from "@cosmicdrift/kumiko-framework/engine";
import { AuthHandlers, CHANGE_PASSWORD_SCREEN_ID } from "./web/constants.ts";

const passwordField = { type: "text", format: "password", required: true } as const;

export const changePasswordScreen: ActionFormScreenDefinition = {
  id: CHANGE_PASSWORD_SCREEN_ID,
  type: "actionForm",
  handler: AuthHandlers.changePassword,
  fields: { oldPassword: passwordField, newPassword: passwordField },
  layout: { sections: [{ fields: ["oldPassword", "newPassword"] }] },
  submitLabel: i18nKey("auth.password.change.submit"),
  successMessage: i18nKey("auth.password.change.done"),
  resetOnSuccess: true,
  cancelTarget: false,
  access: {
    openToAll: {
      reason: "each signed-in user may change their own password, mirroring the change handler",
    },
  },
  // Reached only from account settings, so no nav area resolves it in isolation.
  dormant: true,
  description: "auth.password.change.description",
};
