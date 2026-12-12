// DOM-free login for static sites (plain Astro scripts): fetch plus pure string logic only. It
// must not import auth-client.ts or auth-gate.tsx, which pull in the renderer, React and window
// access at import time. Only the pure modules below are allowed.

import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  AUTH_MFA_CHALLENGE_INFO_QUERY,
  AUTH_MFA_EMAIL_CHALLENGE_RESEND_HANDLER,
} from "../../auth-foundation/web/index.ts";
import { failureFromErrorField, type KnownLoginFailureReason } from "./login-failure.ts";
import { appendReturnTo, type LoginUrlBuilder, NEXT_QUERY_PARAM } from "./login-url.ts";
import { isSafeReturnPath } from "./return-path.ts";
import {
  dispatchQuery,
  dispatchWrite,
  postJson,
  STATIC_UNAUTHENTICATED_REASON,
  STATIC_UNKNOWN_REASON,
  type StaticRequestOptions,
} from "./static-client.ts";

export { NEXT_QUERY_PARAM };

export const STATIC_LOGIN_FAILED_REASON = "login_failed";
export const STATIC_MFA_VERIFY_FAILED_REASON = "mfa_verify_failed";
export const STATIC_MFA_SETUP_REQUIRED_REASON =
  "mfa_setup_required" satisfies KnownLoginFailureReason;

export type StaticAuthResult =
  | { readonly kind: "success"; readonly landingPath?: string }
  | { readonly kind: "mfa-challenge"; readonly challengeToken: string }
  | { readonly kind: "mfa-setup-required" }
  | {
      readonly kind: "failure";
      readonly reason: KnownLoginFailureReason | (string & {});
      readonly retryAfterSeconds?: number;
    };

function failure(
  reason: string,
  retryAfterSeconds?: number,
): Extract<StaticAuthResult, { kind: "failure" }> {
  return {
    kind: "failure",
    reason,
    ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
  };
}

function interpretBody(body: Record<string, unknown>, fallbackReason: string): StaticAuthResult {
  if (body["isSuccess"] === true) {
    const challengeToken = body["challengeToken"];
    if (body["mfaRequired"] === true && typeof challengeToken === "string") {
      return { kind: "mfa-challenge", challengeToken };
    }
    if (body["mfaSetupRequired"] === true) return { kind: "mfa-setup-required" };
    if (body["token"] !== undefined && body["user"] !== undefined) {
      const landingPath = body["landingPath"];
      return typeof landingPath === "string"
        ? { kind: "success", landingPath }
        : { kind: "success" };
    }
  }
  const { reason, retryAfterSeconds } = failureFromErrorField(body["error"], fallbackReason);
  if (reason === STATIC_MFA_SETUP_REQUIRED_REASON) return { kind: "mfa-setup-required" };
  return failure(reason, retryAfterSeconds);
}

async function postAuth(
  path: string,
  payload: Record<string, string>,
  fallbackReason: string,
  options: StaticRequestOptions,
): Promise<StaticAuthResult> {
  const result = await postJson(path, payload, options);
  if (result.kind === "success") return interpretBody(result.data, fallbackReason);
  if (result.reason === STATIC_MFA_SETUP_REQUIRED_REASON) return { kind: "mfa-setup-required" };
  // The flow-specific fallback names the failed step better than the core's generic reasons.
  const reason =
    result.reason === STATIC_UNKNOWN_REASON || result.reason === STATIC_UNAUTHENTICATED_REASON
      ? fallbackReason
      : result.reason;
  return failure(reason, result.retryAfterSeconds);
}

export function loginWithPassword(
  email: string,
  password: string,
  options: StaticRequestOptions = {},
): Promise<StaticAuthResult> {
  return postAuth("/api/auth/login", { email, password }, STATIC_LOGIN_FAILED_REASON, options);
}

export function verifyMfaCode(
  challengeToken: string,
  code: string,
  options: StaticRequestOptions = {},
): Promise<StaticAuthResult> {
  return postAuth(
    "/api/auth/mfa/verify",
    { challengeToken, code },
    STATIC_MFA_VERIFY_FAILED_REASON,
    options,
  );
}

export type StaticMfaFactor = "totp" | "email";

export type StaticMfaResendResult =
  | {
      readonly kind: "resent";
      /** The resend replaces the challenge: later code checks must use this token. */
      readonly challengeToken: string;
      readonly maskedEmail: string;
    }
  | Extract<StaticAuthResult, { kind: "failure" }>;

// undefined on any failure, so a page falls back to a neutral prompt that fits both factors.
export async function mfaChallengeFactor(
  challengeToken: string,
): Promise<StaticMfaFactor | undefined> {
  const result = await dispatchQuery(AUTH_MFA_CHALLENGE_INFO_QUERY, { challengeToken });
  if (result.kind !== "success") return undefined;
  const method = propertyOf(result.data, "method");
  return method === "totp" || method === "email" ? method : undefined;
}

export async function resendMfaEmailCode(
  challengeToken: string,
  options: StaticRequestOptions = {},
): Promise<StaticMfaResendResult> {
  const result = await dispatchWrite(
    AUTH_MFA_EMAIL_CHALLENGE_RESEND_HANDLER,
    { challengeToken },
    options,
  );
  if (result.kind === "failure") {
    const reason =
      result.reason === STATIC_UNKNOWN_REASON || result.reason === STATIC_UNAUTHENTICATED_REASON
        ? STATIC_MFA_VERIFY_FAILED_REASON
        : result.reason;
    return failure(reason, result.retryAfterSeconds);
  }
  const resentToken = propertyOf(result.data, "challengeToken");
  const maskedEmail = propertyOf(result.data, "maskedEmail");
  if (typeof resentToken !== "string" || typeof maskedEmail !== "string") {
    return failure(STATIC_MFA_VERIFY_FAILED_REASON);
  }
  return { kind: "resent", challengeToken: resentToken, maskedEmail };
}

export type IsAppPath = (pathname: string) => boolean;

function pathnameOf(pathAndQuery: string): string {
  const end = pathAndQuery.search(/[?#]/);
  return end === -1 ? pathAndQuery : pathAndQuery.slice(0, end);
}

// `next` is read from a URL, so beyond the shared same-origin check it must also point into the
// app; string logic only, because React Native's URL getters throw.
export function appReturnPath(candidate: unknown, isAppPath: IsAppPath): string | null {
  if (!isSafeReturnPath(candidate)) return null;
  return isAppPath(pathnameOf(candidate)) ? candidate : null;
}

function readAppNext(search: string, isAppPath: IsAppPath): string | null {
  return appReturnPath(new URLSearchParams(search).get(NEXT_QUERY_PARAM), isAppPath);
}

export function postLoginPath(options: {
  readonly search: string;
  readonly landingPath?: string | undefined;
  readonly isAppPath: IsAppPath;
  readonly fallbackPath: string;
}): string {
  const next = readAppNext(options.search, options.isAppPath);
  if (next !== null) return next;
  return appReturnPath(options.landingPath, options.isAppPath) ?? options.fallbackPath;
}

export function forgotPasswordHref(
  forgotPasswordPath: string,
  search: string,
  isAppPath: IsAppPath,
): string {
  return appendReturnTo(forgotPasswordPath, readAppNext(search, isAppPath));
}

export type MarketingLoginPaths = {
  readonly default: string;
  /** Lowercase locale prefix ("de") to its login path. */
  readonly byLocale?: Readonly<Record<string, string>>;
};

function trimTrailingSlashes(pathname: string): string {
  return pathname.replace(/(?<!\/)\/+$/, "");
}

export function isMarketingLoginPath(pathname: string, localePaths: MarketingLoginPaths): boolean {
  const target = trimTrailingSlashes(pathname);
  const loginPaths = [localePaths.default, ...Object.values(localePaths.byLocale ?? {})];
  return loginPaths.some((loginPath) => trimTrailingSlashes(loginPath) === target);
}

function loginPathFor(locale: string, localePaths: MarketingLoginPaths): string {
  const prefix = (locale.toLowerCase().split(/[-_]/)[0] ?? "").trim();
  const byLocale = localePaths.byLocale;
  if (byLocale !== undefined && Object.hasOwn(byLocale, prefix)) {
    return byLocale[prefix] ?? localePaths.default;
  }
  return localePaths.default;
}

// Marketing site to app login: keeps the user's place as `next` when it is an app path, and never
// bounces from a login page back to itself.
export function marketingLoginUrl(options: {
  readonly localePaths: MarketingLoginPaths;
  readonly isAppPath: IsAppPath;
}): LoginUrlBuilder {
  const { localePaths, isAppPath } = options;
  return (locale, returnPath) => {
    const hashAt = returnPath.indexOf("#");
    const pathAndQuery = hashAt === -1 ? returnPath : returnPath.slice(0, hashAt);
    const pathname = pathnameOf(pathAndQuery);
    if (isMarketingLoginPath(pathname, localePaths)) return pathname;
    const loginPath = loginPathFor(locale, localePaths);
    const next = appReturnPath(pathAndQuery, isAppPath);
    return next === null
      ? loginPath
      : `${loginPath}?${NEXT_QUERY_PARAM}=${encodeURIComponent(next)}`;
  };
}
