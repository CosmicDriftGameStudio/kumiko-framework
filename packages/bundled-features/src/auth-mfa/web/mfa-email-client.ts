// Browser side of the e-mail factor's anonymous calls (sign-in challenge and
// pre-auth setup). They go through the generic /api/write and /api/query
// endpoints; the verify and preauth-confirm routes live in mfa-client.ts.

import { failureFromErrorField, type LoginFailure } from "../../auth-email-password/web/index.ts";
import { AuthMfaHandlers, AuthMfaQueries, MFA_FACTORS, type MfaFactor } from "./constants.ts";

export type MfaChallengeInfo =
  | { readonly method: "totp" }
  | { readonly method: "email"; readonly maskedEmail: string }
  | { readonly method: null };

export type MfaEmailResend = { readonly challengeToken: string; readonly maskedEmail: string };

export type MfaEmailSetupPreauthStart = {
  readonly setupToken: string;
  readonly maskedEmail: string;
};

export type MfaDispatchResult<T> =
  | { readonly kind: "success"; readonly data: T }
  | { readonly kind: "failure"; readonly error: LoginFailure };

async function dispatchAnonymous<T>(
  path: "/api/write" | "/api/query",
  type: string,
  payload: Record<string, string>,
  parse: (data: unknown) => T | null,
  fallbackReason: string,
): Promise<MfaDispatchResult<T>> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
  if (res.status === 429) {
    return { kind: "failure", error: { reason: "rate_limited" } };
  }
  // @cast-boundary engine-payload — HTTP-API contract, server-side schema-validated
  const body = (await res.json().catch(() => ({}))) as {
    isSuccess?: boolean;
    data?: unknown;
    error?: unknown;
  };
  if (body.isSuccess === true) {
    const parsed = parse(body.data);
    if (parsed !== null) return { kind: "success", data: parsed };
  }
  return { kind: "failure", error: failureFromErrorField(body.error, fallbackReason) };
}

function stringFields<K extends string>(
  data: unknown,
  keys: readonly K[],
): Record<K, string> | null {
  if (typeof data !== "object" || data === null) return null;
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const value: unknown = Reflect.get(data, key);
    if (typeof value !== "string") return null;
    out[key] = value;
  }
  // @cast-boundary engine-payload — every key was just checked to hold a string
  return out as Record<K, string>;
}

function parseChallengeInfo(data: unknown): MfaChallengeInfo | null {
  if (typeof data !== "object" || data === null) return null;
  const method: unknown = Reflect.get(data, "method");
  if (method === "totp") return { method };
  if (method === null) return { method };
  const fields = stringFields(data, ["maskedEmail"]);
  return method === "email" && fields !== null ? { method, maskedEmail: fields.maskedEmail } : null;
}

function isMfaFactor(value: unknown): value is MfaFactor {
  return MFA_FACTORS.some((factor) => factor === value);
}

function parseMfaOptions(data: unknown): { factors: MfaFactor[] } | null {
  if (typeof data !== "object" || data === null) return null;
  const factors: unknown = Reflect.get(data, "factors");
  if (!Array.isArray(factors) || !factors.every(isMfaFactor)) return null;
  return { factors };
}

// Login hands back only the opaque challenge token; this says which prompt to show.
export async function fetchMfaChallengeInfo(
  challengeToken: string,
): Promise<MfaDispatchResult<MfaChallengeInfo>> {
  return dispatchAnonymous(
    "/api/query",
    AuthMfaQueries.challengeInfo,
    { challengeToken },
    parseChallengeInfo,
    "mfa_verify_failed",
  );
}

export async function resendMfaEmailCode(
  challengeToken: string,
): Promise<MfaDispatchResult<MfaEmailResend>> {
  return dispatchAnonymous(
    "/api/write",
    AuthMfaHandlers.emailChallengeResend,
    { challengeToken },
    (data) => stringFields(data, ["challengeToken", "maskedEmail"]),
    "mfa_verify_failed",
  );
}

// The code is confirmed through confirmMfaSetupPreauth: the preauth-confirm route
// accepts this setupToken like a TOTP one.
export async function startMfaEmailSetupPreauth(
  preauthSetupToken: string,
): Promise<MfaDispatchResult<MfaEmailSetupPreauthStart>> {
  return dispatchAnonymous(
    "/api/write",
    AuthMfaHandlers.enableEmailStartPreauth,
    { preauthSetupToken },
    (data) => stringFields(data, ["setupToken", "maskedEmail"]),
    "setup_failed",
  );
}

// Which second factors the server offers; the pre-auth setup screen renders its choice from this.
export async function fetchMfaOptions(): Promise<MfaDispatchResult<{ factors: MfaFactor[] }>> {
  return dispatchAnonymous(
    "/api/query",
    AuthMfaQueries.mfaOptions,
    {},
    parseMfaOptions,
    "setup_failed",
  );
}
