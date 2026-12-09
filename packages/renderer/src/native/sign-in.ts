import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { identityOf, type NativeSession } from "./native-session.ts";

export type SignInOutcome =
  | { readonly kind: "signed-in"; readonly session: NativeSession }
  /** The account has a second factor. The challenge token lives in component state only: never stored, never logged. */
  | { readonly kind: "mfa-required"; readonly challengeToken: string }
  /** The server demands a second factor the account has not set up; that happens on the web. */
  | { readonly kind: "mfa-setup-required" }
  | { readonly kind: "wrong-credentials" }
  | { readonly kind: "no-membership" }
  | { readonly kind: "account-locked" }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

export type SignInFailure = Exclude<
  SignInOutcome,
  { kind: "signed-in" | "mfa-required" | "mfa-setup-required" }
>;

type SignInFailureKind = "wrong-credentials" | "no-membership" | "account-locked" | "rate-limited";

const FAILURE_BY_STATUS: Readonly<Record<number, SignInFailureKind>> = {
  401: "wrong-credentials",
  403: "no-membership",
  423: "account-locked",
  429: "rate-limited",
};

const MESSAGE_KEY_BY_FAILURE: Readonly<Record<SignInFailure["kind"], string>> = {
  "wrong-credentials": "kumiko.native.signIn.wrongCredentials",
  "no-membership": "kumiko.native.signIn.noMembership",
  "account-locked": "kumiko.native.signIn.accountLocked",
  "rate-limited": "kumiko.native.signIn.rateLimited",
  unexpected: "kumiko.native.signIn.unexpected",
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/** The session a successful login or verify answer (`{ isSuccess, token, user: { id, roles } }`) carries. */
export function sessionOfReply(body: Record<string, unknown>): NativeSession | undefined {
  const token = body["token"];
  const user = body["user"];
  if (typeof token !== "string" || token === "" || !isRecord(user)) return undefined;
  const id = user["id"];
  const roles = user["roles"];
  if (typeof id !== "string" || !isStringArray(roles)) return undefined;
  return { token, user: { id, roles, ...identityOf(user) } };
}

/** A whole number of seconds from the Retry-After header; anything else counts as absent. */
export function retryAfterSecondsOf(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  return header !== null && /^\d+$/.test(header) ? Number(header) : undefined;
}

/** POST /api/auth/login answers `{ isSuccess, token, user: { id, roles } }`. */
export function interpretSignInReply(
  status: number,
  body: unknown,
  retryAfterSeconds?: number,
): SignInOutcome {
  if (status === 429) {
    return { kind: "rate-limited", ...(retryAfterSeconds !== undefined && { retryAfterSeconds }) };
  }
  const failure = FAILURE_BY_STATUS[status];
  if (failure !== undefined) return { kind: failure };
  if (status < 200 || status >= 300 || !isRecord(body) || body["isSuccess"] !== true) {
    return { kind: "unexpected" };
  }
  if (body["mfaSetupRequired"] === true) return { kind: "mfa-setup-required" };
  if (body["mfaRequired"] === true) {
    const challengeToken = body["challengeToken"];
    return typeof challengeToken === "string" && challengeToken !== ""
      ? { kind: "mfa-required", challengeToken }
      : { kind: "unexpected" };
  }
  const session = sessionOfReply(body);
  return session === undefined ? { kind: "unexpected" } : { kind: "signed-in", session };
}

export function signInMessageKey(failure: SignInFailure): string {
  return MESSAGE_KEY_BY_FAILURE[failure.kind];
}

/** The rate-limit text; it names the wait when the server did. */
export function rateLimitedText(
  retryAfterSeconds: number | undefined,
  t: (key: string, params?: Readonly<Record<string, unknown>>) => string,
): string {
  return retryAfterSeconds === undefined
    ? t("kumiko.native.signIn.rateLimited")
    : t("kumiko.native.signIn.rateLimitedRetry", { seconds: retryAfterSeconds });
}

/** The text of a failure. */
export function signInMessage(
  failure: SignInFailure,
  t: (key: string, params?: Readonly<Record<string, unknown>>) => string,
): string {
  if (failure.kind === "rate-limited") return rateLimitedText(failure.retryAfterSeconds, t);
  return t(signInMessageKey(failure));
}

// The login answer names no email; the one typed in stands in until the server sends it.
export function withTypedEmail(session: NativeSession, typedEmail: string): NativeSession {
  const typed = typedEmail.trim();
  if (session.user.email !== undefined || typed === "") return session;
  return { ...session, user: { ...session.user, email: typed } };
}

export async function signIn(options: {
  readonly serverUrl: string;
  readonly email: string;
  readonly password: string;
  readonly locale?: string;
  readonly send?: FetchLike;
}): Promise<SignInOutcome> {
  try {
    const send = options.send ?? globalThis.fetch;
    const response = await send(`${options.serverUrl}/api/auth/login`, {
      method: "POST",
      // The login answer sets cookies; the server refuses cookie and bearer token together.
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(options.locale !== undefined && { [LOCALE_HEADER_NAME]: options.locale }),
      },
      body: JSON.stringify({ email: options.email.trim(), password: options.password }),
    });
    const body: unknown = await response.json().catch(() => null);
    const outcome = interpretSignInReply(response.status, body, retryAfterSecondsOf(response));
    return outcome.kind === "signed-in"
      ? { kind: "signed-in", session: withTypedEmail(outcome.session, options.email) }
      : outcome;
  } catch {
    return { kind: "unexpected" };
  }
}
