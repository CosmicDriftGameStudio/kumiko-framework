// Pure constants — client-marked so auth-passkey/web/ may import handler QNs
// without pulling the feature's server runtime barrel.
import { AUTH_PASSKEY_LOGIN_VERIFY_HANDLER } from "../../auth-foundation/web/index.ts";

export const AUTH_PASSKEY_FEATURE = "auth-passkey" as const;

export const AuthPasskeyHandlers = {
  registerOptions: "auth-passkey:write:register-options",
  registerVerify: "auth-passkey:write:register-verify",
  registerCodeRequest: "auth-passkey:write:register-code-request",
  rename: "auth-passkey:write:rename",
  remove: "auth-passkey:write:delete",
  adminResetRemove: "auth-passkey:write:admin-reset-remove",
  loginOptions: "auth-passkey:write:login-options",
  loginVerify: AUTH_PASSKEY_LOGIN_VERIFY_HANDLER,
} as const;

export const AuthPasskeyQueries = {
  list: "auth-passkey:query:user-passkey:list",
  status: "auth-passkey:query:user-passkey:status",
  adminResetCount: "auth-passkey:query:admin-reset-count",
  registerConfirmation: "auth-passkey:query:register-confirmation",
} as const;

export const AuthPasskeyErrorCodes = {
  invalidChallenge: "passkey_invalid_challenge",
  registrationFailed: "passkey_registration_failed",
  alreadyRegistered: "passkey_already_registered",
  notFound: "passkey_not_found",
  loginFailed: "passkey_login_failed",
  reauthRequired: "passkey_reauth_required",
  emailNotVerified: "passkey_email_not_verified",
  codeInvalid: "passkey_code_invalid",
} as const;

export const PASSKEY_CHALLENGE_TTL_SECONDS = 300;

export const AUTH_PASSKEY_MINE_SCREEN_ID = "my-passkeys" as const;
export const AUTH_PASSKEY_MINE_SCREEN_QN =
  `${AUTH_PASSKEY_FEATURE}:screen:${AUTH_PASSKEY_MINE_SCREEN_ID}` as const;
export const AUTH_PASSKEY_RENAME_SCREEN_ID = "passkey-rename" as const;
/** Extension-section name shared by the account-security dashboard panel and `authPasskeyClient()`. */
export const PASSKEY_ADD_PANEL_COMPONENT = "passkey-add-panel" as const;
