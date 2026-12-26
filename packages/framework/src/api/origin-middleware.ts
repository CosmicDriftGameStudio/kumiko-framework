import type { Context, Next } from "hono";
import { Routes, STATE_CHANGING_METHODS } from "./api-constants.ts";
import { getAuthTransport } from "./auth-middleware.ts";

// Canonical comparable form for an Origin / allowlist entry: lowercased, no
// trailing slash. Origin headers are scheme+host(+port) without a path, but
// config entries are hand-written and may carry a stray slash or mixed case.
// The lookbehind keeps the trailing-slash trim linear on long slash runs.
export function normalizeOrigin(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/(?<!\/)\/+$/, "");
}

// Exact-match against a pre-normalized allowlist. No wildcards by design:
// `*.example.eu` would re-admit the tenant subdomains this guard exists to
// shut out.
export function isOriginAllowed(origin: string, normalizedAllowlist: ReadonlySet<string>): boolean {
  return normalizedAllowlist.has(normalizeOrigin(origin));
}

// True when a state-changing request carries an Origin (or Sec-Fetch-Site)
// signal that marks it as coming from outside the allowlist.
export function isForeignCookieOrigin(c: Context, allowlist: ReadonlySet<string>): boolean {
  if (!STATE_CHANGING_METHODS.has(c.req.method)) return false;

  const origin = c.req.header("origin");
  if (origin !== undefined) return !isOriginAllowed(origin, allowlist);

  // No Origin header — older browsers, and some same-origin POSTs in Safari.
  // Fall back to the Fetch-Metadata Sec-Fetch-Site signal: only an explicit
  // cross-site marker counts as foreign here (it's a relation, not an origin,
  // so it can't be matched against the allowlist).
  return c.req.header("sec-fetch-site") === "cross-site";
}

// The event stream is a GET that answers with the cookie holder's data. An EventSource on its own
// address sends no Origin, so the request's host decides then.
export function isForeignEventStream(c: Context, allowlist: ReadonlySet<string>): boolean {
  if (c.req.method !== "GET" || c.req.path !== `/api${Routes.sse}`) return false;

  const origin = c.req.header("origin");
  if (origin !== undefined) return !isOriginAllowed(origin, allowlist);

  const host = c.req.header("host")?.toLowerCase();
  return ![...allowlist].some((entry) => URL.canParse(entry) && new URL(entry).host === host);
}

export function rejectOrigin(c: Context): Response {
  return c.json(
    {
      error: {
        code: "origin_not_allowed",
        httpStatus: 403,
        message: "request origin is not allowed",
        i18nKey: "auth.errors.originNotAllowed",
      },
    },
    403,
  );
}

// WebSocket upgrades are GETs, so originMiddleware/csrfMiddleware never see
// them — yet a cookie-authenticated upgrade from a foreign page is a
// cross-site WebSocket hijack. Bearer transports can't be set by a browser
// WebSocket and need no check.
export function isWebSocketOriginAllowed(
  c: Context,
  normalizedAllowlist: ReadonlySet<string> | undefined,
): boolean {
  if (getAuthTransport(c) !== "cookie") return true;
  const origin = c.req.header("origin");
  if (origin === undefined || origin === "null") return false;
  // With an allowlist there is deliberately no same-host fallback: wide
  // cookieDomain setups are exactly where a sibling subdomain is the attacker.
  if (normalizedAllowlist !== undefined && normalizedAllowlist.size > 0) {
    return isOriginAllowed(origin, normalizedAllowlist);
  }
  return isSameHostOrigin(c);
}

// The request's own host is a safe extra origin only with host-only session
// cookies: no sibling host ever receives them.
export function isSameHostOrigin(c: Context): boolean {
  const origin = c.req.header("origin");
  if (origin === undefined || origin === "null") return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const requestHost = c.req.header("host")?.toLowerCase();
  return requestHost !== undefined && originHost === requestHost;
}

export function publicOriginOf(baseUrl: string): string | undefined {
  try {
    const origin = new URL(baseUrl).origin;
    return origin === "null" ? undefined : normalizeOrigin(origin);
  } catch {
    return undefined;
  }
}

// Server-side Origin-allowlist guard — an additional CSRF-hardening layer on
// top of the double-submit token (csrf-middleware) for deployments that widen
// the auth cookie across subdomains via AuthRoutesConfig.cookieDomain. A wide
// cookie means an XSS on ANY subdomain (e.g. a tenant status page) can read
// the JS-readable kumiko_csrf cookie and forge an authenticated state-changing
// request. Pinning the request Origin to the apex + admin host (never tenant
// subdomains) closes that vector even for "simple requests" (text/plain or
// form-encoded) that skip the CORS preflight and reach the server.
//
// Runs AFTER authMiddleware (reads the authTransport flag) with the same scope
// as the CSRF guard: only cookie-authenticated, state-changing requests.
// Bearer-auth requests skip — browsers cannot set Authorization cross-origin,
// and native clients send no/foreign Origin, so guarding them would be a
// false-positive with no CSRF vector to defend.
export function originMiddleware(
  allowedOrigins: readonly string[],
  options: { readonly allowRequestHost?: boolean } = {},
) {
  const allowlist: ReadonlySet<string> = new Set(allowedOrigins.map(normalizeOrigin));
  return async (c: Context, next: Next) => {
    const transport = getAuthTransport(c);
    if (transport !== "cookie") return next();
    // Everything else (same-site, same-origin, none, absent) falls through to
    // the CSRF token. Note: the CSRF token alone does NOT stop a same-site
    // subdomain XSS — it can read the wide cookie — but that attack uses
    // fetch/XHR, which always sends an Origin header and is already rejected
    // by the allowlist branch inside isForeignCookieOrigin. The residual is
    // only the no-Origin-yet-Sec-Fetch-Site combo, which no current browser
    // emits for state-changing requests.
    if (isRejectedOrigin(c, allowlist, options.allowRequestHost === true)) return rejectOrigin(c);
    return next();
  };
}

function isRejectedOrigin(
  c: Context,
  allowlist: ReadonlySet<string>,
  allowRequestHost: boolean,
): boolean {
  return isForeignCookieOrigin(c, allowlist) && !(allowRequestHost && isSameHostOrigin(c));
}

// Fail-closed boot check: a wide cookieDomain shares the JS-readable
// kumiko_csrf cookie across every subdomain, so a subdomain XSS can read it and
// defeat the double-submit CSRF check. Without an Origin allowlist there is no
// server-side barrier left — refuse to boot in that configuration unless the
// operator opts out explicitly. Called once from buildServer.
export function assertOriginGuardConfig(
  auth:
    | { cookieDomain?: string; allowedOrigins?: readonly string[]; unsafeSkipOriginCheck?: boolean }
    | undefined,
): void {
  const widensCookieAcrossSubdomains = Boolean(auth?.cookieDomain);
  const hasAllowlist = (auth?.allowedOrigins?.length ?? 0) > 0;
  const optedOut = auth?.unsafeSkipOriginCheck === true;
  // Contradictory config: the opt-out asks to skip the Origin guard, but a
  // non-empty allowlist still registers it in buildServer — the flag would be
  // silently ignored. Force the operator to pick one rather than guess.
  if (optedOut && hasAllowlist) {
    throw new Error(
      "[kumiko:boot] auth.unsafeSkipOriginCheck: true disables the Origin guard, but " +
        "auth.allowedOrigins is also set — the allowlist would still be enforced, ignoring " +
        "the opt-out. Remove one: keep allowedOrigins to enforce the guard, or drop it to skip.",
    );
  }
  if (widensCookieAcrossSubdomains && !hasAllowlist && !optedOut) {
    throw new Error(
      "[kumiko:boot] auth.cookieDomain widens the session cookie across subdomains, but " +
        "auth.allowedOrigins is empty — the JS-readable kumiko_csrf cookie would be reachable " +
        "from every subdomain (e.g. tenant pages) with no server-side Origin check, defeating " +
        "CSRF protection. Set auth.allowedOrigins to the apex + admin host, or set " +
        "auth.unsafeSkipOriginCheck: true to accept the risk explicitly.",
    );
  }
}

// An explicit allowlist always wins and is strict. Without one, a known public
// origin still enables the guard, but only for host-only cookies (no
// cookieDomain) and never against an explicit opt-out.
type OriginGuardAuthConfig = {
  cookieDomain?: string;
  allowedOrigins?: readonly string[];
  publicOrigin?: string;
  unsafeSkipOriginCheck?: boolean;
};

type OriginGuardSettings = {
  readonly allowedOrigins: readonly string[];
  readonly allowRequestHost: boolean;
};

function resolveOriginGuardSettings(
  auth: OriginGuardAuthConfig | undefined,
): OriginGuardSettings | undefined {
  if (auth?.allowedOrigins && auth.allowedOrigins.length > 0) {
    return { allowedOrigins: auth.allowedOrigins, allowRequestHost: false };
  }
  if (auth?.publicOrigin === undefined || auth.unsafeSkipOriginCheck === true) return undefined;
  if (auth.cookieDomain) return undefined;
  return { allowedOrigins: [auth.publicOrigin], allowRequestHost: true };
}

export function resolveOriginGuard(
  auth: OriginGuardAuthConfig | undefined,
): ReturnType<typeof originMiddleware> | undefined {
  const settings = resolveOriginGuardSettings(auth);
  return (
    settings &&
    originMiddleware(settings.allowedOrigins, { allowRequestHost: settings.allowRequestHost })
  );
}

// These routes run before any auth, so the cookie-transport gate of
// originMiddleware never fires; requests without Origin and without
// Sec-Fetch-Site: cross-site (native apps, server clients) pass.
export function sessionMintingOriginMiddleware(
  allowedOrigins: readonly string[],
  options: { readonly allowRequestHost?: boolean } = {},
) {
  const allowlist: ReadonlySet<string> = new Set(allowedOrigins.map(normalizeOrigin));
  return async (c: Context, next: Next) =>
    isRejectedOrigin(c, allowlist, options.allowRequestHost === true) ? rejectOrigin(c) : next();
}

export function resolveSessionMintingOriginGuard(
  auth: OriginGuardAuthConfig | undefined,
): ReturnType<typeof sessionMintingOriginMiddleware> | undefined {
  const settings = resolveOriginGuardSettings(auth);
  return (
    settings &&
    sessionMintingOriginMiddleware(settings.allowedOrigins, {
      allowRequestHost: settings.allowRequestHost,
    })
  );
}
