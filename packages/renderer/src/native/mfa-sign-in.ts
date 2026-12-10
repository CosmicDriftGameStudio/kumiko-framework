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
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

export type MfaVerifyFailure = Exclude<MfaVerifyOutcome, { kind: "signed-in" }>;

const MESSAGE_KEY_BY_FAILURE: Readonly<Record<MfaVerifyFailure["kind"], string>> = {
  "wrong-code": "kumiko.native.mfa.wrongCode",
  "challenge-expired": "kumiko.native.mfa.challengeExpired",
  "too-many-attempts": "kumiko.native.mfa.tooManyAttempts",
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
    default:
      return { kind: "unexpected" };
  }
}

/** POST /api/auth/mfa/verify with the challenge from the login answer; the code is a TOTP code or a recovery code. */
export async function verifyMfaCode(options: {
  readonly serverUrl: string;
  readonly challengeToken: string;
  readonly code: string;
  readonly locale?: string;
  readonly send?: FetchLike;
}): Promise<MfaVerifyOutcome> {
  try {
    const send = options.send ?? globalThis.fetch;
    const response = await send(`${options.serverUrl}/api/auth/mfa/verify`, {
      method: "POST",
      // Like the login: the answer sets cookies, and the server refuses cookie and bearer token together.
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(options.locale !== undefined && { [LOCALE_HEADER_NAME]: options.locale }),
      },
      body: JSON.stringify({
        challengeToken: options.challengeToken,
        code: options.code.replace(/\s+/g, ""),
      }),
    });
    if (response.status === 429) {
      const retryAfterSeconds = retryAfterSecondsOf(response);
      return {
        kind: "rate-limited",
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      };
    }
    const body: unknown = await response.json().catch(() => null);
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
