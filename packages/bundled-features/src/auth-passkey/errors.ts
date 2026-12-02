import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { unprocessable } from "../shared/index.ts";
import { AuthPasskeyErrorCodes as Code } from "./web/constants.ts";

export { AuthPasskeyErrorCodes as AuthPasskeyErrors } from "./web/constants.ts";

export function invalidPasskeyChallenge(): WriteFailure {
  return unprocessable(Code.invalidChallenge, "auth.passkey.errors.invalidChallenge");
}

export function passkeyRegistrationFailed(): WriteFailure {
  return unprocessable(Code.registrationFailed, "auth.passkey.errors.registrationFailed");
}

export function passkeyAlreadyRegistered(): WriteFailure {
  return unprocessable(Code.alreadyRegistered, "auth.passkey.errors.alreadyRegistered");
}

export function passkeyNotFound(): WriteFailure {
  return unprocessable(Code.notFound, "auth.passkey.errors.notFound");
}

// One answer for every login refusal (unknown credential, bad signature, counter
// regression, blocked account, no membership) so the response reveals nothing about which.
export function passkeyLoginFailed(): WriteFailure {
  return unprocessable(Code.loginFailed, "auth.passkey.errors.loginFailed");
}

export function passkeyReauthRequired(): WriteFailure {
  return unprocessable(Code.reauthRequired, "auth.passkey.errors.reauthRequired");
}

export function passkeyEmailNotVerified(): WriteFailure {
  return unprocessable(Code.emailNotVerified, "auth.passkey.errors.emailNotVerified");
}

export function passkeyCodeInvalid(): WriteFailure {
  return unprocessable(Code.codeInvalid, "auth.passkey.errors.codeInvalid");
}
