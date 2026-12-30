// API-internal constants. Features should never need these —
// they register handlers, the framework handles routing.

export const Routes = {
  health: "/health",
  healthReady: "/health/ready",
  version: "/version",
  write: "/write",
  batch: "/batch",
  query: "/query",
  queryBatch: "/query-batch",
  command: "/command",
  sse: "/sse",
  stream: "/stream",
  mcp: "/mcp",
  exportXlsx: "/export/xlsx",
  auth: "/auth",
  authLogin: "/auth/login",
  authRequestLoginCode: "/auth/request-login-code",
  authLoginWithCode: "/auth/login-with-code",
  authRequestLoginLink: "/auth/request-login-link",
  authLoginLinkInfo: "/auth/login-link-info",
  authPasskeyLoginOptions: "/auth/passkey/login-options",
  authPasskeyLoginVerify: "/auth/passkey/login-verify",
  authSessionExchange: "/auth/session-exchange",
  authMfaVerify: "/auth/mfa/verify",
  authMfaPreauthEnableStart: "/auth/mfa/preauth-enable-start",
  authMfaPreauthConfirm: "/auth/mfa/preauth-confirm",
  authLogout: "/auth/logout",
  authSession: "/auth/session",
  authSessionDevice: "/auth/session/device",
  authSessionRenew: "/auth/session/renew",
  authTenants: "/auth/tenants",
  authSwitchTenant: "/auth/switch-tenant",
  authRequestPasswordReset: "/auth/request-password-reset",
  authResetPassword: "/auth/reset-password",
  authRequestEmailVerification: "/auth/request-email-verification",
  authVerifyEmail: "/auth/verify-email",
  authRequestAccountUnlock: "/auth/request-account-unlock",
  authConfirmAccountUnlock: "/auth/confirm-account-unlock",
  authSignupRequest: "/auth/signup-request",
  authSignupConfirm: "/auth/signup-confirm",
  authSignupLinkInfo: "/auth/signup-link-info",
  // Tenant invite (magic link): 3 separate accept endpoints for clear
  // branch separation. Plus invite-info as public-readable details so
  // the frontend can show "You're invited to tenant X as role Y" before
  // the user submits.
  authInviteAccept: "/auth/invite-accept",
  authInviteAcceptWithLogin: "/auth/invite-accept-with-login",
  authInviteSignupComplete: "/auth/invite-signup-complete",
  authInviteInfo: "/auth/invite-info",
  files: "/files",
  schema: "/schema",
  clientErrors: "/client-errors",
} as const;

// The query a sign-in page asks before anyone is signed in: which sign-in methods and mail flows exist.
// The auth middleware answers it without a session even in an app without anonymousAccess.
export const LOGIN_OPTIONS_QUERY = "auth-email-password:query:login-options";

// Routes that must be reachable WITHOUT a valid JWT.
// The auth middleware skips these paths.
export const PUBLIC_API_PATHS: ReadonlySet<string> = new Set([
  `/api${Routes.authLogin}`,
  `/api${Routes.authRequestLoginCode}`,
  `/api${Routes.authPasskeyLoginOptions}`,
  `/api${Routes.authLoginWithCode}`,
  `/api${Routes.authRequestLoginLink}`,
  `/api${Routes.authLoginLinkInfo}`,
  `/api${Routes.authPasskeyLoginVerify}`,
  `/api${Routes.authSessionExchange}`,
  // Authenticates by device secret in the body, sets no cookie, so it stays
  // out of SESSION_MINTING_PUBLIC_API_PATHS (no login-CSRF surface).
  `/api${Routes.authSessionRenew}`,
  `/api${Routes.authMfaVerify}`,
  `/api${Routes.authMfaPreauthEnableStart}`,
  `/api${Routes.authMfaPreauthConfirm}`,
  `/api${Routes.authRequestPasswordReset}`,
  `/api${Routes.authResetPassword}`,
  `/api${Routes.authRequestEmailVerification}`,
  `/api${Routes.authVerifyEmail}`,
  `/api${Routes.authRequestAccountUnlock}`,
  `/api${Routes.authConfirmAccountUnlock}`,
  `/api${Routes.authSignupRequest}`,
  `/api${Routes.authSignupConfirm}`,
  `/api${Routes.authSignupLinkInfo}`,
  // invite-accept requires a JWT (logged-in user, branch 1) — NOT public.
  // invite-accept-with-login (branch 2) and invite-signup-complete
  // (branch 3) are anonymous and need the public skip.
  `/api${Routes.authInviteAcceptWithLogin}`,
  `/api${Routes.authInviteSignupComplete}`,
  `/api${Routes.authInviteInfo}`,
  `/api${Routes.health}`,
  `/api${Routes.healthReady}`,
  `/api${Routes.version}`,
  `/api${Routes.clientErrors}`,
]);

// Public routes that answer with a fresh session cookie; a foreign page could
// post to them and sign the victim into the attacker's account (login CSRF),
// so the Origin guard covers them although no auth runs there.
export const SESSION_MINTING_PUBLIC_API_PATHS: ReadonlySet<string> = new Set([
  `/api${Routes.authLogin}`,
  `/api${Routes.authLoginWithCode}`,
  `/api${Routes.authPasskeyLoginVerify}`,
  `/api${Routes.authSessionExchange}`,
  `/api${Routes.authMfaVerify}`,
  `/api${Routes.authMfaPreauthConfirm}`,
  `/api${Routes.authSignupConfirm}`,
  `/api${Routes.authInviteAcceptWithLogin}`,
  `/api${Routes.authInviteSignupComplete}`,
]);

// Every other route in `Routes` — explicit, so a route can never fall
// through to "public" by simply being absent from PUBLIC_API_PATHS. A
// completeness test checks every `Routes` entry against the union of this
// set and PUBLIC_API_PATHS, so a new route with neither entry fails CI
// instead of shipping open.
export const NON_PUBLIC_API_PATHS: ReadonlySet<string> = new Set([
  `/api${Routes.write}`,
  `/api${Routes.batch}`,
  `/api${Routes.query}`,
  `/api${Routes.queryBatch}`,
  `/api${Routes.command}`,
  `/api${Routes.sse}`,
  `/api${Routes.stream}`,
  `/api${Routes.mcp}`,
  `/api${Routes.exportXlsx}`,
  // Namespace prefix used only for body-limit registration
  // (`/api/auth/*` in route-registrars.ts) — never dispatched as its own
  // route, so it carries no auth bypass either way. Classified non-public
  // to keep the completeness check total.
  `/api${Routes.auth}`,
  `/api${Routes.authLogout}`,
  `/api${Routes.authSession}`,
  `/api${Routes.authSessionDevice}`,
  `/api${Routes.authTenants}`,
  `/api${Routes.authSwitchTenant}`,
  // invite-accept requires a JWT (Branch 1, see PUBLIC_API_PATHS above).
  `/api${Routes.authInviteAccept}`,
  `/api${Routes.files}`,
  `/api${Routes.schema}`,
]);

// Paths that need a session but no tenant: without a token they answer 401
// before any tenant resolution, so an unresolvable tenant can never turn
// "not logged in" into a 400 tenant_required. The framework's MCP route joins them so
// a client's first call without any credential gets the 401 that starts its OAuth
// sign-in; without that route /api/mcp belongs to the app, which may serve it anonymously.
const SESSION_REQUIRED_API_PREFIXES: readonly string[] = [`/api${Routes.auth}/`];
const SESSION_REQUIRED_API_EXACT_PATHS: ReadonlySet<string> = new Set([`/api${Routes.schema}`]);

export function isSessionRequiredApiPath(path: string, mcpRouteMounted: boolean): boolean {
  return (
    SESSION_REQUIRED_API_EXACT_PATHS.has(path) ||
    (mcpRouteMounted && path === `/api${Routes.mcp}`) ||
    SESSION_REQUIRED_API_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

// Opt-out from the default request-body-size cap (registerBodyLimit applies
// it to all of /api/* by construction — a new route needs no entry here to
// be covered). Only routes with their own, deliberately different size
// contract belong on this list; forgetting an entry is safe (over-limited,
// not unlimited), so keep it as short as the actual exceptions.
export const BODY_LIMIT_OPT_OUT_PATHS: ReadonlySet<string> = new Set([
  // Multipart uploads validate size against `maxUploadSize`/field `maxSize`
  // (often >1 MiB) after Hono's multipart parse, not before — the generic
  // JSON cap would reject legitimate uploads before that check ever runs.
  `/api${Routes.files}`,
]);

// authEndpointRateLimit (L2) exceptions, exact method+path match, no prefix/glob.
// A forgotten entry here is safe (over-limited, not unlimited).
export const AUTH_RATE_LIMIT_EXEMPT_ROUTES: ReadonlyArray<{
  readonly method: string;
  readonly path: string;
}> = [{ method: "GET", path: `/api${Routes.authTenants}` }];

export function isAuthRateLimitExempt(method: string, path: string): boolean {
  return AUTH_RATE_LIMIT_EXEMPT_ROUTES.some(
    (route) => route.method === method && route.path === path,
  );
}

// Methods that can mutate server state. GET/HEAD/OPTIONS are safe under
// CORS + SameSite-cookie semantics and skip the CSRF / Origin guards entirely.
export const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

// Tenant transports for unauthenticated callers on public endpoints. JWT
// users carry tenantId in the signed token; anonymous callers must declare
// the tenant out-of-band — header for SPA/mobile, cookie for browser-direct
// access. The middleware reads header first, then cookie, then falls back to
// `anonymousAccess.tenantResolver` and finally `anonymousAccess.defaultTenantId`.
export const TENANT_HEADER_NAME = "X-Tenant";

// Client-declared active UI locale (BCP-47). Read once per request in
// request-id-middleware.ts, before auth, so it reaches public routes
// (e.g. signup-request) too. Falls back to Accept-Language, then the app's
// boot-configured defaultLocale, when absent or malformed — see
// request-locale.ts and handler-context.ts's ctx.locale resolution.
export const LOCALE_HEADER_NAME = "X-Locale";

// Internal-only signal set by buildServer's app.notFound() to mark "no
// route matched" 404s so tryHonoFirst (server-runtime) can tell them apart
// from a matched route's own deliberate 404 (e.g. default-deny reads).
// Never reaches a client: tryHonoFirst and every
// direct app.fetch() passthrough strip it before the response leaves the
// process, since its presence would otherwise let a caller distinguish
// "unregistered path" from "registered path, access denied" — a leak the
// denying routes deliberately collapse into one status code.
export const NO_ROUTE_MATCH_HEADER_NAME = "X-Kumiko-No-Route-Match";

// Every query answer carries the app clock (`ctx.clock`, a fixed clock in tests and screenshot
// runs) as an ISO instant, so the UI's "As of" and relative times follow the app, not the device.
// The renderer reads it by the same name (renderer/src/server-clock.ts).
export const APP_NOW_HEADER_NAME = "X-Kumiko-Now";

export type Route = (typeof Routes)[keyof typeof Routes];
