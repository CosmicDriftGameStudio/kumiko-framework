export {
  AUTH_PASSKEY_FEATURE,
  AuthPasskeyErrorCodes,
  AuthPasskeyHandlers,
  AuthPasskeyQueries,
} from "./constants.ts";
export { defaultTranslations } from "./i18n.ts";
export type {
  PasskeyResult,
  PasskeyWriteClient,
  SignInWithPasskeyOptions,
} from "./passkey-client.ts";
export { isPasskeySupported, registerPasskey, signInWithPasskey } from "./passkey-client.ts";
