// Pure constants — client-marked so auth-passkey/web/ may import handler QNs
// without pulling the feature's server runtime barrel.
export const AUTH_PASSKEY_FEATURE = "auth-passkey" as const;

export const AuthPasskeyHandlers = {
  registerOptions: "auth-passkey:write:register-options",
  registerVerify: "auth-passkey:write:register-verify",
  rename: "auth-passkey:write:rename",
  remove: "auth-passkey:write:delete",
  loginOptions: "auth-passkey:write:login-options",
  loginVerify: "auth-passkey:write:login-verify",
} as const;

export const AuthPasskeyQueries = {
  list: "auth-passkey:query:user-passkey:list",
} as const;

export const AuthPasskeyErrorCodes = {
  invalidChallenge: "passkey_invalid_challenge",
  registrationFailed: "passkey_registration_failed",
  alreadyRegistered: "passkey_already_registered",
  notFound: "passkey_not_found",
  loginFailed: "passkey_login_failed",
} as const;

export const PASSKEY_CHALLENGE_TTL_SECONDS = 300;
