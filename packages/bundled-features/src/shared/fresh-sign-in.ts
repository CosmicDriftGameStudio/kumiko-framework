import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  FrameworkReasons,
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";

export const FRESH_SIGN_IN_MAX_AGE_SECONDS = 300;

const CLOCK_SKEW_TOLERANCE_SECONDS = 60;

// Fail closed: a missing signedInAt (older session, session-exchange, tenant switch of such a
// session) and every token principal count as not fresh.
export function freshSignInFailure(user: SessionUser): WriteFailure | null {
  if (user.pat === undefined && isFreshSignIn(user.signedInAt)) return null;
  return writeFailure(
    new UnprocessableError(FrameworkReasons.freshSignInRequired, {
      i18nKey: "errors.freshSignInRequired",
      ...(user.signInMethod !== undefined && { details: { signInMethod: user.signInMethod } }),
    }),
  );
}

function isFreshSignIn(signedInAt: number | undefined): boolean {
  if (signedInAt === undefined) return false;
  const ageSeconds = Math.floor(Date.now() / 1000) - signedInAt;
  return ageSeconds >= -CLOCK_SKEW_TOLERANCE_SECONDS && ageSeconds <= FRESH_SIGN_IN_MAX_AGE_SECONDS;
}
