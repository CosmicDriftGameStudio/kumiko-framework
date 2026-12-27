import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import { unprocessable } from "../shared/index.ts";
import { AuthExternalIdentityErrors as Code } from "./constants.ts";

// One answer for every refused token, so the response reveals nothing about which check failed.
export function invalidIdentityToken(): WriteFailure {
  return unprocessable(Code.invalidToken, "auth.externalIdentity.errors.invalidToken");
}

export function identityTaken(): WriteFailure {
  return unprocessable(Code.identityTaken, "auth.externalIdentity.errors.identityTaken");
}

export function lastSignInMethod(): WriteFailure {
  return unprocessable(Code.lastSignInMethod, "auth.externalIdentity.errors.lastSignInMethod");
}

export function externalIdentityNotFound(): WriteFailure {
  return unprocessable(Code.notFound, "auth.externalIdentity.errors.notFound");
}

export function emailNotVerified(): WriteFailure {
  return unprocessable(Code.emailNotVerified, "auth.externalIdentity.errors.emailNotVerified");
}

export function unknownIdentity(): WriteFailure {
  return unprocessable(Code.unknownIdentity, "auth.externalIdentity.errors.unknownIdentity");
}

export function originalSignInRequired(): WriteFailure {
  return unprocessable(
    Code.originalSignInRequired,
    "auth.externalIdentity.errors.originalSignInRequired",
  );
}
