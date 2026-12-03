import { MFA_FACTORS, type MfaFactor } from "./web/constants.ts";

export const DEFAULT_MFA_FACTORS: readonly MfaFactor[] = ["totp"];

export function resolveMfaFactors(factors: readonly MfaFactor[] | undefined): readonly MfaFactor[] {
  const resolved = factors ?? DEFAULT_MFA_FACTORS;
  if (resolved.length === 0) {
    throw new Error("[auth-mfa] `factors` must not be empty");
  }
  const unknown = resolved.filter((factor) => !MFA_FACTORS.includes(factor));
  if (unknown.length > 0) {
    throw new Error(
      `[auth-mfa] unknown factor(s) ${unknown.join(", ")}; allowed: ${MFA_FACTORS.join(", ")}`,
    );
  }
  if (new Set(resolved).size !== resolved.length) {
    throw new Error("[auth-mfa] `factors` must not contain duplicates");
  }
  return resolved;
}

// The acting admin confirms a reset with an authenticator code, so without "totp" no admin could ever reset.
export function assertAdminResetFactors(adminReset: unknown, factors: readonly MfaFactor[]): void {
  if (adminReset && !factors.includes("totp")) {
    throw new Error(
      '[auth-mfa] adminReset needs "totp" in factors, the acting admin confirms with an authenticator code',
    );
  }
}
