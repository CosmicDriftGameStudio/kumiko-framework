import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  createHmacTokenCodec,
  type HmacTokenVerifyResult,
  isUserTenantPayload,
  type UserTenantPayload,
} from "./hmac-token-codec.ts";

// A token without `method` is a TOTP/recovery challenge (the original shape,
// still valid). `method: "email"` names the mailed code by requestId and
// carries the masked address for the verify screen.
export type MfaChallengePayload = UserTenantPayload & {
  readonly method?: "email";
  readonly requestId?: string;
  readonly maskedEmail?: string;
};

function isMfaChallengePayload(value: unknown): value is MfaChallengePayload {
  if (!isUserTenantPayload(value)) return false;
  const method: unknown = Reflect.get(value, "method");
  if (method === undefined) return true;
  return (
    method === "email" &&
    typeof Reflect.get(value, "requestId") === "string" &&
    typeof Reflect.get(value, "maskedEmail") === "string"
  );
}

// Domain-separated from mfa-preauth-setup (see hmac-token-codec). Single-use is
// enforced by the consumer via burnToken (purpose "mfa-challenge"); this codec
// only signs and verifies. Brute-forcing the code behind a valid token is
// limited separately in mfa-verify-attempts.ts.
const codec = createHmacTokenCodec("mfa-challenge", isMfaChallengePayload);

export function signMfaChallengeToken(
  payload: MfaChallengePayload,
  ttlMinutes: number,
  secret: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): { token: string; expiresAt: Temporal.Instant } {
  return codec.sign(payload, ttlMinutes, secret, now);
}

export type VerifyMfaChallengeResult = HmacTokenVerifyResult<MfaChallengePayload>;

export function verifyMfaChallengeToken(
  token: string,
  secret: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): VerifyMfaChallengeResult {
  return codec.verify(token, secret, now);
}
