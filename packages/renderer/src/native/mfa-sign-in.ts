import { isRecord } from "../headless/is-record.ts";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import type { NativeSession } from "./native-session.ts";
import { rateLimitedText, retryAfterSecondsOf, sessionOfReply } from "./sign-in.ts";

export type MfaVerifyOutcome =
  | { readonly kind: "signed-in"; readonly session: NativeSession }
  | { readonly kind: "wrong-code" }
  /** The challenge is spent or timed out: the password step has to be repeated. */
  | { readonly kind: "challenge-expired" }
  | { readonly kind: "too-many-attempts" }
  | { readonly kind: "resend-too-soon" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

export type MfaVerifyFailure = Exclude<MfaVerifyOutcome, { kind: "signed-in" }>;

const MESSAGE_KEY_BY_FAILURE: Readonly<Record<MfaVerifyFailure["kind"], string>> = {
  "wrong-code": "kumiko.native.mfa.wrongCode",
  "challenge-expired": "kumiko.native.mfa.challengeExpired",
  "too-many-attempts": "kumiko.native.mfa.tooManyAttempts",
  "resend-too-soon": "kumiko.native.mfa.resendTooSoon",
  "rate-limited": "kumiko.native.signIn.rateLimited",
  unexpected: "kumiko.native.signIn.unexpected",
};

export function mfaVerifyMessage(
  failure: MfaVerifyFailure,
  t: (key: string, params?: Readonly<Record<string, unknown>>) => string,
): string {
  if (failure.kind === "rate-limited") return rateLimitedText(failure.retryAfterSeconds, t);
  return t(MESSAGE_KEY_BY_FAILURE[failure.kind]);
}

// The server sends `error` as a reason string or as an object whose details or code carry it.
function reasonOf(error: unknown): string | undefined {
  if (typeof error === "string") return error;
  if (!isRecord(error)) return undefined;
  const details = error["details"];
  const reason = isRecord(details) ? details["reason"] : undefined;
  if (typeof reason === "string") return reason;
  return typeof error["code"] === "string" ? error["code"] : undefined;
}

function failureOfReason(reason: string | undefined): MfaVerifyFailure {
  switch (reason) {
    case "invalid_totp_code":
    case "invalid_recovery_code":
    case "invalid_email_code":
    // The server refuses a code of the wrong length before it checks it.
    case "invalid_body":
      return { kind: "wrong-code" };
    case "email_code_expired":
    case "invalid_challenge_token":
      return { kind: "challenge-expired" };
    case "too_many_attempts":
      return { kind: "too-many-attempts" };
    case "resend_too_soon":
      return { kind: "resend-too-soon" };
    default:
      return { kind: "unexpected" };
  }
}

type ServerCall = {
  readonly serverUrl: string;
  readonly locale?: string;
  readonly send?: FetchLike;
  readonly headers?: Readonly<Record<string, string>>;
};

async function postAnonymous(
  path: string,
  payload: Record<string, unknown>,
  options: ServerCall,
): Promise<{ readonly response: Response; readonly body: unknown }> {
  const send = options.send ?? globalThis.fetch;
  const response = await send(`${options.serverUrl}${path}`, {
    method: "POST",
    // Like the login: the answer may set cookies, and the server refuses cookie and bearer token together.
    credentials: "omit",
    headers: {
      "content-type": "application/json",
      ...options.headers,
      accept: "application/json",
      ...(options.locale !== undefined && { [LOCALE_HEADER_NAME]: options.locale }),
    },
    body: JSON.stringify(payload),
  });
  const body: unknown = await response.json().catch(() => null);
  return { response, body };
}

function rateLimitedOf(response: Response): MfaVerifyFailure {
  const retryAfterSeconds = retryAfterSecondsOf(response);
  return { kind: "rate-limited", ...(retryAfterSeconds !== undefined && { retryAfterSeconds }) };
}

/** POST /api/auth/mfa/verify with the challenge from the login answer; the code is a TOTP code or a recovery code. */
export async function verifyMfaCode(
  options: ServerCall & { readonly challengeToken: string; readonly code: string },
): Promise<MfaVerifyOutcome> {
  try {
    const { response, body } = await postAnonymous(
      "/api/auth/mfa/verify",
      { challengeToken: options.challengeToken, code: options.code.replace(/\s+/g, "") },
      options,
    );
    if (response.status === 429) return rateLimitedOf(response);
    if (!isRecord(body)) return { kind: "unexpected" };
    if (body["isSuccess"] === true) {
      const session = sessionOfReply(body);
      return session === undefined ? { kind: "unexpected" } : { kind: "signed-in", session };
    }
    return failureOfReason(reasonOf(body["error"]));
  } catch {
    return { kind: "unexpected" };
  }
}

/** How the second factor arrives; login hands back only the opaque challenge token. */
export type MfaChallengeInfo =
  { readonly method: "totp" } | { readonly method: "email"; readonly maskedEmail: string };

export async function readMfaChallengeInfo(
  options: ServerCall & { readonly challengeToken: string },
): Promise<MfaChallengeInfo | undefined> {
  try {
    const { body } = await postAnonymous(
      "/api/query",
      {
        type: "auth-mfa:query:challenge-info",
        payload: { challengeToken: options.challengeToken },
      },
      options,
    );
    const data = isRecord(body) ? body["data"] : undefined;
    if (!isRecord(data)) return undefined;
    if (data["method"] === "totp") return { method: "totp" };
    const maskedEmail = data["maskedEmail"];
    return data["method"] === "email" && typeof maskedEmail === "string"
      ? { method: "email", maskedEmail }
      : undefined;
  } catch {
    return undefined;
  }
}

export type MfaResendOutcome =
  | { readonly kind: "sent"; readonly challengeToken: string; readonly maskedEmail: string }
  | MfaVerifyFailure;

/** Mails a new code; the old code and the old challenge token stop working. */
export async function resendMfaEmailCode(
  options: ServerCall & { readonly challengeToken: string },
): Promise<MfaResendOutcome> {
  try {
    const { response, body } = await postAnonymous(
      "/api/write",
      {
        type: "auth-mfa:write:email-challenge-resend",
        payload: { challengeToken: options.challengeToken },
      },
      options,
    );
    if (response.status === 429) return rateLimitedOf(response);
    if (!isRecord(body)) return { kind: "unexpected" };
    const data = body["data"];
    if (body["isSuccess"] !== true || !isRecord(data))
      return failureOfReason(reasonOf(body["error"]));
    const challengeToken = data["challengeToken"];
    const maskedEmail = data["maskedEmail"];
    return typeof challengeToken === "string" && typeof maskedEmail === "string"
      ? { kind: "sent", challengeToken, maskedEmail }
      : { kind: "unexpected" };
  } catch {
    return { kind: "unexpected" };
  }
}
