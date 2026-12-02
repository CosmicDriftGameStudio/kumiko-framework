import { handlerFieldLabelKey, handlerTitleKey } from "@cosmicdrift/kumiko-framework/engine";
import { AuthPasskeyHandlers as H } from "./web/constants.ts";
import { AUTH_PASSKEY_I18N } from "./web/screen-i18n.ts";

export const AUTH_PASSKEY_HANDLER_I18N: Readonly<
  Record<string, { readonly en: string; readonly de: string }>
> = {
  [handlerTitleKey(H.rename)]: { en: "Rename passkey", de: "Passkey umbenennen" },
  [handlerFieldLabelKey(H.rename, "id")]: { en: "Passkey", de: "Passkey" },
  [handlerFieldLabelKey(H.rename, "name")]: { en: "Name", de: "Name" },
  [handlerTitleKey(H.remove)]: { en: "Delete passkey", de: "Passkey löschen" },
  [handlerFieldLabelKey(H.remove, "id")]: { en: "Passkey", de: "Passkey" },
  "auth-passkey:entity:__action-form__:field:id": { en: "Passkey", de: "Passkey" },
};

export const AUTH_PASSKEY_TRANSLATION_KEYS: Readonly<
  Record<string, { readonly en: string; readonly de: string }>
> = { ...AUTH_PASSKEY_I18N, ...AUTH_PASSKEY_HANDLER_I18N };
