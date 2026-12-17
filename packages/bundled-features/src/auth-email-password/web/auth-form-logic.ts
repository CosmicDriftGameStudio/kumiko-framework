// Pure form helpers shared by auth screens. Extracted so unit tests can
// pin password / rate-limit / redirect rules without mounting React.

export type PasswordPairIssue = "too_short" | "mismatch";

/** Client-side password + confirm check before calling signup/reset APIs. */
export function passwordPairIssue(
  password: string,
  confirmPassword: string,
  minLength = 8,
): PasswordPairIssue | null {
  if (password.length < minLength) return "too_short";
  if (password !== confirmPassword) return "mismatch";
  return null;
}

/** Maps server `retryAfterSeconds` to whole minutes for i18n interpolation. */
export function retryAfterMinutes(retryAfterSeconds?: number): number | undefined {
  if (retryAfterSeconds === undefined) return undefined;
  return Math.ceil(retryAfterSeconds / 60);
}

/** Resolves post-login redirect: string template or function of the screen's args. */
export function resolveLoggedInHref<Args>(
  href: string | ((args: Args) => string),
  args: Args,
): string {
  return typeof href === "function" ? href(args) : href;
}

/** The server's `landingPath` (auth.postAuthLanding) wins over the screen's
 *  loggedInHref prop — that prop is a deprecated per-app fallback. */
export function resolvePostAuthHref<Args>(
  landingPath: string | undefined,
  href: string | ((args: Args) => string),
  args: Args,
): string {
  return landingPath ?? resolveLoggedInHref(href, args);
}

export const LOGIN_CODE_LENGTH = 6;
export const LOGIN_CODE_RESEND_WAIT_SECONDS = 30;

/** "23 s" below a minute, "4:59" from there on. */
export function formatWaitTime(totalSeconds: number): string {
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

// Typed input reaches this pattern, so anything longer than a valid address is rejected before matching.
const MAX_EMAIL_LENGTH = 254;

// Same rule as the former pattern ^[^\s@]+@[^\s@]+\.[^\s@]+$, checked without backtracking.
export function isPlausibleEmail(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length > MAX_EMAIL_LENGTH || /\s/.test(trimmed)) return false;
  const at = trimmed.indexOf("@");
  if (at < 1 || at !== trimmed.lastIndexOf("@")) return false;
  return trimmed.slice(at + 2, -1).includes(".");
}
export const LOGIN_CODE_REQUEST_ID_PARAM = "requestId";
export const LOGIN_CODE_PARAM = "code";

export type LoginCodeLink = { readonly requestId: string; readonly code: string | null };

/** The requestId (query) and code (fragment, so it stays out of access logs) a sign-in mail link carries; null without a requestId, code null unless it is 6 digits. */
export function readLoginCodeLink(search: string, hash: string): LoginCodeLink | null {
  const requestId = new URLSearchParams(search).get(LOGIN_CODE_REQUEST_ID_PARAM);
  if (requestId === null || requestId === "") return null;
  const code = new URLSearchParams(hash.replace(/^#/, "")).get(LOGIN_CODE_PARAM);
  const wellFormed = code !== null && new RegExp(`^\\d{${LOGIN_CODE_LENGTH}}$`).test(code);
  return { requestId, code: wellFormed ? code : null };
}

/** The same search string without the request parameter of the link. */
export function searchWithoutLoginCodeLink(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(LOGIN_CODE_REQUEST_ID_PARAM);
  const rest = params.toString();
  return rest === "" ? "" : `?${rest}`;
}

/** The same fragment without the single-use code. */
export function hashWithoutLoginCode(hash: string): string {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  params.delete(LOGIN_CODE_PARAM);
  const rest = params.toString();
  return rest === "" ? "" : `#${rest}`;
}
