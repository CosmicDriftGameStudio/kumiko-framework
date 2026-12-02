export type { AuthPasskeyFeatureOptions } from "./feature.ts";
export { createAuthPasskeyFeature } from "./feature.ts";
export { passkeyOptionsFromFeature } from "./feature-exports.ts";
export { userPasskeyEntity, userPasskeyTable } from "./schema/user-passkey.ts";
export {
  AUTH_PASSKEY_FEATURE,
  AuthPasskeyErrorCodes,
  AuthPasskeyHandlers,
  AuthPasskeyQueries,
} from "./web/constants.ts";
