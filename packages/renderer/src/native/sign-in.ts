import { type FetchLike, LOCALE_HEADER_NAME } from "../live/index.ts";
import { identityOf, type NativeSession } from "./native-session.ts";

export type SignInOutcome =
  | { readonly kind: "signed-in"; readonly session: NativeSession }
  | { readonly kind: "mfa-required" }
  | { readonly kind: "wrong-credentials" }
  | { readonly kind: "no-membership" }
  | { readonly kind: "account-locked" }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "unexpected" };

export type SignInFailure = Exclude<SignInOutcome, { kind: "signed-in" }>;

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
  "mfa-required": "kumiko.native.signIn.mfaRequired",
  unexpected: "kumiko.native.signIn.unexpected",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/** POST /api/auth/login answers `{ isSuccess, token, user: { id, roles } }`. */
export function interpretSignInReply(status: number, body: unknown): SignInOutcome {
  const failure = FAILURE_BY_STATUS[status];
  if (failure !== undefined) return { kind: failure };
  if (status < 200 || status >= 300 || !isRecord(body) || body["isSuccess"] !== true) {
    return { kind: "unexpected" };
  }
  if (body["mfaRequired"] === true || body["mfaSetupRequired"] === true) {
    return { kind: "mfa-required" };
  }
  const token = body["token"];
  const user = body["user"];
  if (typeof token !== "string" || token === "" || !isRecord(user)) return { kind: "unexpected" };
  const id = user["id"];
  const roles = user["roles"];
  if (typeof id !== "string" || !isStringArray(roles)) return { kind: "unexpected" };
  return { kind: "signed-in", session: { token, user: { id, roles, ...identityOf(user) } } };
}

export function signInMessageKey(failure: SignInFailure): string {
  return MESSAGE_KEY_BY_FAILURE[failure.kind];
}

// The login answer names no email; the one typed in stands in until the server sends it.
function withTypedEmail(
  outcome: Extract<SignInOutcome, { kind: "signed-in" }>,
  typedEmail: string,
): SignInOutcome {
  const { user } = outcome.session;
  if (user.email !== undefined || typedEmail.trim() === "") return outcome;
  return {
    kind: "signed-in",
    session: { ...outcome.session, user: { ...user, email: typedEmail.trim() } },
  };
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
    const outcome = interpretSignInReply(response.status, body);
    return outcome.kind === "signed-in" ? withTypedEmail(outcome, options.email) : outcome;
  } catch {
    return { kind: "unexpected" };
  }
}
