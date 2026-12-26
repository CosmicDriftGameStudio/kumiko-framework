import { isRecord } from "../headless/is-record.ts";
import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { appUserOf, type NativeSession } from "./native-session.ts";

export type SignInOutcome =
  | { readonly kind: "signed-in"; readonly session: NativeSession }
  /** The account has a second factor. The challenge token lives in component state only: never stored, never logged. */
  | { readonly kind: "mfa-required"; readonly challengeToken: string }
  /** The server demands a second factor the account has not set up; that happens on the web. */
  | { readonly kind: "mfa-setup-required" }
  | { readonly kind: "wrong-credentials" }
  | { readonly kind: "no-membership" }
  | { readonly kind: "account-locked"; readonly retryAfterSeconds?: number }
  | { readonly kind: "rate-limited"; readonly retryAfterSeconds?: number }
  | { readonly kind: "unexpected" };

export type SignInFailure = Exclude<
  SignInOutcome,
  { kind: "signed-in" | "mfa-required" | "mfa-setup-required" }
>;

type SignInFailureKind = "wrong-credentials" | "no-membership";

const FAILURE_BY_STATUS: Readonly<Record<number, SignInFailureKind>> = {
  401: "wrong-credentials",
  403: "no-membership",
};

const MESSAGE_KEY_BY_FAILURE: Readonly<Record<SignInFailure["kind"], string>> = {
  "wrong-credentials": "kumiko.native.signIn.wrongCredentials",
  "no-membership": "kumiko.native.signIn.noMembership",
  "account-locked": "kumiko.native.signIn.accountLocked",
  "rate-limited": "kumiko.native.signIn.rateLimited",
  unexpected: "kumiko.native.signIn.unexpected",
};

const ACCOUNT_LOCKED_I18N_KEY = "auth.errors.accountLocked";

// The lock answers 423 or, without a status map in the app, 422: the response key names it either way.
function lockOf(status: number, body: unknown): SignInOutcome | undefined {
  const error = isRecord(body) ? body["error"] : undefined;
  const key = isRecord(error) ? error["i18nKey"] : undefined;
  if (status !== 423 && key !== ACCOUNT_LOCKED_I18N_KEY) return undefined;
  const details = isRecord(error) ? error["details"] : undefined;
  const seconds = isRecord(details) ? details["retryAfterSeconds"] : undefined;
  return {
    kind: "account-locked",
    ...(typeof seconds === "number" && seconds > 0 && { retryAfterSeconds: seconds }),
  };
}

/** The session a successful login or verify answer (`{ isSuccess, token, user: { id, roles } }`) carries. */
export function sessionOfReply(body: Readonly<Record<string, unknown>>): NativeSession | undefined {
  const token = body["token"];
  const user = body["user"];
  if (typeof token !== "string" || token === "") return undefined;
  const appUser = appUserOf(user);
  return appUser === undefined ? undefined : { token, user: appUser };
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
  const lock = lockOf(status, body);
  if (lock !== undefined) return lock;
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
  if (failure.kind === "account-locked" && failure.retryAfterSeconds !== undefined) {
    const minutes = Math.ceil(failure.retryAfterSeconds / 60);
    return t("kumiko.native.signIn.accountLockedRetry", { minutes });
  }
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
  /** Extra request headers, e.g. the device name; this file stays free of React Native. */
  readonly headers?: Readonly<Record<string, string>>;
}): Promise<SignInOutcome> {
  try {
    const send = options.send ?? globalThis.fetch;
    const response = await send(`${options.serverUrl}/api/auth/login`, {
      method: "POST",
      // The login answer sets cookies; the server refuses cookie and bearer token together.
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        ...options.headers,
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
