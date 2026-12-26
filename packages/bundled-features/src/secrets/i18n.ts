import { SECRETS_ERROR_KEYS } from "./web/constants.ts";

export const SECRETS_I18N = {
  [SECRETS_ERROR_KEYS.unknownKey]: {
    en: "Unknown credentials.",
  },
  [SECRETS_ERROR_KEYS.writeDenied]: {
    en: "You are not allowed to change these credentials.",
  },
  [SECRETS_ERROR_KEYS.invalidValue]: {
    en: "This value is not valid for these credentials.",
  },
} as const;
