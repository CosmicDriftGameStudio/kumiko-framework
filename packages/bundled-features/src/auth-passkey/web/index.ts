export {
  type AuthPasskeyClientFeature,
  type AuthPasskeyClientOptions,
  authPasskeyClient,
} from "./client-plugin.ts";
export {
  AUTH_PASSKEY_FEATURE,
  AUTH_PASSKEY_MINE_SCREEN_ID,
  AUTH_PASSKEY_MINE_SCREEN_QN,
  AuthPasskeyErrorCodes,
  AuthPasskeyHandlers,
  AuthPasskeyQueries,
  PASSKEY_ADD_PANEL_COMPONENT,
} from "./constants.ts";
export { defaultTranslations } from "./i18n.ts";
export { PasskeyAddPanel, suggestPasskeyName } from "./passkey-add-panel.tsx";
export type {
  PasskeyResult,
  PasskeyWriteClient,
  SignInWithPasskeyOptions,
} from "./passkey-client.ts";
export { isPasskeySupported, registerPasskey, signInWithPasskey } from "./passkey-client.ts";
