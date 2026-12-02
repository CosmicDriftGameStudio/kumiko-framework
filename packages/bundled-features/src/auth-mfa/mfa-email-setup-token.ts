import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  createHmacTokenCodec,
  type HmacTokenVerifyResult,
  isUserTenantPayload,
  type UserTenantPayload,
} from "./hmac-token-codec.ts";

// Names the mailed enrollment code for a pre-auth (no session) setup. It
// travels through the framework's single preauth-confirm route, which only
// knows `{ setupToken, code }`, so the confirm handler tells this token apart
// from a TOTP setup token by its own HMAC domain.
export type MfaEmailSetupPayload = UserTenantPayload & { readonly requestId: string };

function isMfaEmailSetupPayload(value: unknown): value is MfaEmailSetupPayload {
  return isUserTenantPayload(value) && typeof Reflect.get(value, "requestId") === "string";
}

const codec = createHmacTokenCodec("mfa-email-setup", isMfaEmailSetupPayload);

export function signMfaEmailSetupToken(
  payload: {
    readonly userId: string;
    readonly tenantId: TenantId;
    readonly requestId: string;
    readonly claimId?: string;
  },
  ttlMinutes: number,
  secret: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): { token: string; expiresAt: Temporal.Instant } {
  return codec.sign(payload, ttlMinutes, secret, now);
}

export function verifyMfaEmailSetupToken(
  token: string,
  secret: string,
  now: Temporal.Instant = Temporal.Now.instant(),
): HmacTokenVerifyResult<MfaEmailSetupPayload> {
  return codec.verify(token, secret, now);
}
