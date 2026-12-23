// Browser side of POST /api/auth/mfa/verify — completes the two-step
// login that LoginScreen started when the server responded with mfaRequired.
// Uses the same fetch/CSRF pattern as auth-email-password's login(), but runs
// before a session exists, so it does not call csrfHeader(). The response is
// byte-identical to /auth/login's ({isSuccess, token, user} | {isSuccess:
// false, error}) because auth-routes.ts uses mintSessionAndRespond() for both
// routes.

import {
  failureFromErrorField,
  type LoginFailure,
  type LoginResponse,
  toLoginResponse,
} from "../../auth-email-password/web/index.ts";

const VERIFY_PATH = "/api/auth/mfa/verify";
const PREAUTH_CONFIRM_PATH = "/api/auth/mfa/preauth-confirm";

type MfaPostResult<T> =
  | { readonly kind: "success"; readonly data: T }
  | { readonly kind: "failure"; readonly error: LoginFailure };

export type MfaVerifyResult = MfaPostResult<LoginResponse>;

type MfaResponseBody = {
  readonly isSuccess?: boolean;
  readonly error?: unknown;
  readonly token?: string;
  readonly user?: LoginResponse["user"];
  readonly landingPath?: string;
} & Partial<MfaSetupPreauthStart>;

async function postMfa<T>(
  path: string,
  payload: Record<string, string>,
  fallbackReason: string,
  dataOf: (body: MfaResponseBody) => T | null,
): Promise<MfaPostResult<T>> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 429) {
    return { kind: "failure", error: { reason: "rate_limited" } };
  }
  // @cast-boundary engine-payload — HTTP-API contract, server-side schema-validated
  const body = (await res.json().catch(() => ({}))) as MfaResponseBody;
  const data = body.isSuccess === true ? dataOf(body) : null;
  return data === null
    ? { kind: "failure", error: failureFromErrorField(body.error, fallbackReason) }
    : { kind: "success", data };
}

function loginOf({ token, user, landingPath }: MfaResponseBody): LoginResponse | null {
  return token !== undefined && user !== undefined
    ? toLoginResponse(token, user, landingPath)
    : null;
}

export async function verifyMfaChallenge(
  challengeToken: string,
  code: string,
): Promise<MfaVerifyResult> {
  return postMfa(VERIFY_PATH, { challengeToken, code }, "mfa_verify_failed", loginOf);
}

export type MfaSetupPreauthStart = {
  readonly setupToken: string;
  readonly otpauthUri: string;
  readonly recoveryCodes: readonly string[];
};

export type MfaSetupPreauthStartResult = MfaPostResult<MfaSetupPreauthStart>;

// Browser side of POST /api/auth/mfa/preauth-enable-start — lets a user
// blocked at login by MFA enforcement generate a TOTP secret/QR without a
// session, using the preauthSetupToken carried by login()'s
// mfa-setup-required result. No JWT/cookie is issued here (see the route
// comment in auth-routes.ts); the response's
// setupToken is consumed by confirmMfaSetupPreauth below.
export async function startMfaSetupPreauth(
  preauthSetupToken: string,
  accountLabel: string,
): Promise<MfaSetupPreauthStartResult> {
  return postMfa(
    "/api/auth/mfa/preauth-enable-start",
    { preauthSetupToken, accountLabel },
    "setup_failed",
    ({ setupToken, otpauthUri, recoveryCodes }) =>
      setupToken !== undefined && otpauthUri !== undefined && recoveryCodes !== undefined
        ? { setupToken, otpauthUri, recoveryCodes }
        : null,
  );
}

// Browser side of POST /api/auth/mfa/preauth-confirm — completes both the
// enrollment started by startMfaSetupPreauth and the login
// mfa-setup-required block. Its response mirrors /auth/mfa/verify's and is
// minted via the same mintSessionAndRespond(), so both share loginOf.
export async function confirmMfaSetupPreauth(
  setupToken: string,
  code: string,
): Promise<MfaVerifyResult> {
  return postMfa(PREAUTH_CONFIRM_PATH, { setupToken, code }, "mfa_setup_confirm_failed", loginOf);
}
