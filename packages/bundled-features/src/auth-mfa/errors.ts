import {
  AccessDeniedError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { unprocessable } from "../shared/index.ts";
import { AuthMfaErrorCodes as Code } from "./web/constants.ts";

export { AuthMfaErrorCodes as AuthMfaErrors } from "./web/constants.ts";

export function mfaAlreadyEnabled(): WriteFailure {
  return unprocessable(Code.mfaAlreadyEnabled, "auth.mfa.errors.mfaAlreadyEnabled");
}

// Two confirms at once both pass the "already enabled" check; the unique index rejects the second.
export function enrollmentFailure(failure: WriteFailure): WriteFailure {
  return failure.error.code === "unique_violation" ? mfaAlreadyEnabled() : failure;
}

export function mfaNotEnabled(): WriteFailure {
  return unprocessable(Code.mfaNotEnabled, "auth.mfa.errors.mfaNotEnabled");
}

export function invalidSetupToken(): WriteFailure {
  return unprocessable(Code.invalidSetupToken, "auth.mfa.errors.invalidSetupToken");
}

export function invalidTotpCode(): WriteFailure {
  return unprocessable(Code.invalidTotpCode, "auth.mfa.errors.invalidTotpCode");
}

export function invalidRecoveryCode(): WriteFailure {
  return unprocessable(Code.invalidRecoveryCode, "auth.mfa.errors.invalidRecoveryCode");
}

export function invalidChallengeToken(): WriteFailure {
  return unprocessable(Code.invalidChallengeToken, "auth.mfa.errors.invalidChallengeToken");
}

export function mfaOtherFactorActive(): WriteFailure {
  return unprocessable(Code.mfaOtherFactorActive, "auth.mfa.errors.mfaOtherFactorActive");
}

export function invalidEmailCode(): WriteFailure {
  return unprocessable(Code.invalidEmailCode, "auth.mfa.errors.invalidEmailCode");
}

export function emailCodeExpired(): WriteFailure {
  return unprocessable(Code.emailCodeExpired, "auth.mfa.errors.emailCodeExpired");
}

export function noEmailAddress(): WriteFailure {
  return unprocessable(Code.noEmailAddress, "auth.mfa.errors.noEmailAddress");
}

// retryAfterSeconds drives the resend button countdown — must stay > 0.
export function resendTooSoon(retryAfterSeconds: number): WriteFailure {
  return unprocessable(Code.resendTooSoon, "auth.mfa.errors.resendTooSoon", {
    retryAfterSeconds,
  });
}

// retryAfterSeconds drives the login UI countdown — must stay > 0.
export function tooManyAttempts(retryAfterSeconds: number): WriteFailure {
  return unprocessable(Code.tooManyAttempts, "auth.mfa.errors.tooManyAttempts", {
    retryAfterSeconds,
  });
}

export function reauthFailed(): WriteFailure {
  return unprocessable(Code.reauthFailed, "auth.mfa.errors.reauthFailed");
}

export function resetNeedsOwnMfa(): WriteFailure {
  return unprocessable(Code.resetNeedsOwnMfa, "auth.mfa.errors.resetNeedsOwnMfa");
}

export function cannotResetOwn(): WriteFailure {
  return unprocessable(Code.cannotResetOwn, "auth.mfa.errors.cannotResetOwn");
}

// One answer for unknown user, foreign tenant, non-member and outranking target, so the reply
// does not reveal whether a user exists elsewhere.
export function resetNotAllowed(): WriteFailure {
  return writeFailure(
    new AccessDeniedError({
      message: "this user's two-step verification cannot be reset",
      i18nKey: "auth.mfa.errors.resetNotAllowed",
    }),
  );
}
