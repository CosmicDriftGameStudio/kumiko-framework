import { handlerTranslationKeys } from "@cosmicdrift/kumiko-framework/engine";

// The AI assistant and its approval prompts name a handler by its title key; without
// one the user reads the raw handler name. de/es live in the locale packages.
export const AUTH_EMAIL_PASSWORD_HANDLER_I18N = handlerTranslationKeys("auth-email-password", {
  writes: {
    logout: { title: { en: "Sign out" } },
  },
});

export const AUTH_EMAIL_PASSWORD_SCREEN_I18N = {
  "screen:change-password.title": { en: "Change password" },
  "auth.password.change.description": { en: "At least 8 characters." },
  "auth.password.change.submit": { en: "Change password" },
  "auth.password.change.done": { en: "Password changed." },
  "auth-email-password:entity:__action-form__:field:oldPassword": { en: "Current password" },
  "auth-email-password:entity:__action-form__:field:newPassword": { en: "New password" },
} as const;
