import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Context, MiddlewareHandler, Next } from "hono";
import { getCookie } from "hono/cookie";
import { TENANT_TEARDOWN_STATUSES } from "../engine/active-membership.ts";
import { createAnonymousUser } from "../engine/system-user.ts";
import type {
  IsTenantlessAnonymousHandler,
  TenantlessEntryKind,
} from "../engine/tenantless-anonymous.ts";
import { parseTenantId, SYSTEM_TENANT_ID } from "../engine/types/identifiers.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { createFallbackLogger, scrubLogText } from "../logging/index.ts";
import { isSessionRequiredApiPath, Routes, TENANT_HEADER_NAME } from "./api-constants.ts";
import type { JwtHelper } from "./jwt.ts";
import { isForeignCookieOrigin } from "./origin-middleware.ts";
import { requestContext } from "./request-context.ts";
import { setRequestChannel, setRequestIdentity } from "./request-context-internals.ts";

import {
  clearSessionCookies,
  getSessionCookies,
  hasDuplicateSessionCookie,
} from "./session-cookies.ts";

const USER_KEY = "pipelineUser";
const AUTH_TRANSPORT_KEY = "authTransport";
const TOKEN_VERIFIED_KEY = "tokenVerified";
const TOKEN_CLAIMS_RESOLVED_KEY = "tokenClaimsResolved";
const STALE_CREDENTIAL_KEY = "staleCredentialCode";
const AUTH_TOKEN_EXPIRY_KEY = "authTokenExpiry";

export const CSRF_HEADER_NAME = "X-CSRF-Token";

// Prefix that marks a bearer token as a long-lived Personal Access Token
// rather than a JWT session. The personal-access-tokens feature mints tokens
// with this prefix and declares it as its tokenVerifier shape (kind:
// "prefix") — kept here so both sides import the same literal.
export const PAT_TOKEN_PREFIX = "kpat_";

// Which wire the current request authenticated over. Downstream
// csrf-middleware reads this: cookie-auth gets a CSRF-token check, bearer
// does not (headers aren't set cross-origin by browsers, so there is no
// CSRF vector on a bearer-only client).
export type AuthTransport = "cookie" | "bearer";

// Status of a sid from the server's perspective. The sessions feature owns
// the DB-backed implementation; middleware just consults whatever function
// the app wires in. "blocked" = sid is live but the user it belongs to is
// locked (restricted/deleted) — defense-in-depth so a missed session-revoke
// can't keep a locked account authenticated. "not_a_member" = sid is live but
// the user no longer holds a membership in the session's tenant.
export type AuthSessionStatus =
  "live" | "revoked" | "expired" | "missing" | "blocked" | "not_a_member";

// A "live" result may carry roles re-derived from the DB instead of the JWT's
// frozen roles claim. Bare "live" means the principal has no user row
// (bootstrap/system actor) or no sessionChecker is wired; the middleware then
// falls back to payload.roles. Lookup errors are not converted to "live": they
// propagate and fail the request.
export type AuthSessionCheckResult =
  AuthSessionStatus | { readonly status: "live"; readonly roles: readonly string[] };

export function sessionCheckStatus(result: AuthSessionCheckResult): AuthSessionStatus {
  return typeof result === "string" ? result : result.status;
}

// Called by the middleware after JWT-verify. Gets the sid AND the expected
// userId from the JWT's `sub` — the checker MUST confirm the session row
// both exists + is live AND belongs to expectedUserId. Without the userId
// cross-check, a compromised-sid-but-valid-JWT combination from two
// different users could slip through (defense-in-depth: the JWT signing
// secret is the main control, but we don't want a single leaked sid to
// matter when the attacker already knows the userId too).
export type AuthSessionChecker = (
  sid: string,
  expectedUserId: string,
) => Promise<AuthSessionCheckResult>;

// Resolves a raw bearer token into a SessionUser, or null when no registered
// provider claims it (or the claiming provider rejects it as unknown/revoked/
// expired). Wired generically from the auth-foundation `tokenVerifier`
// extension-point registry — the middleware has no PAT/JWT-specific
// knowledge, it just consults whatever the app wired in and short-circuits
// the JWT path on a hit.
export type TokenVerifier = (rawToken: string) => Promise<SessionUser | null>;

// Same resolver the login and switch-tenant paths run (dispatcher.resolveAuthClaims).
export type AuthClaimsResolver = (user: SessionUser) => Promise<Record<string, unknown>>;

export type TenantLifecycleStatusResolver = (
  tenantId: TenantId,
) => Promise<{ readonly status: string } | null>;

export type AuthMiddlewareOptions = {
  // Called after JWT-verify when the token carries a sid. If the checker
  // reports anything other than "live", the request is rejected with 401.
  // Omit to run in stateless-JWT mode (any valid JWT is accepted).
  readonly sessionChecker?: AuthSessionChecker;
  // Called for bearer tokens, BEFORE jwt.verify. On a hit the middleware
  // sets the returned SessionUser and skips the JWT path entirely; on a
  // miss (null) falls through to jwt.verify. Wired from the auth-foundation
  // `tokenVerifier` extension-point registry — generic across providers
  // (PAT, future JWT-provider, ...), the middleware itself has no
  // provider-specific knowledge. Omit to disable non-JWT bearer auth.
  readonly tokenVerifier?: TokenVerifier;
  // Opt-in: when set, requests without a JWT are treated as anonymous
  // callers instead of being rejected with 401. The middleware synthesises
  // a SessionUser with id="anonymous" and roles=["anonymous"], scoped to a
  // tenantId resolved through the chain documented on AnonymousAccessConfig.
  readonly anonymousAccess?: AnonymousAccessResolved;
  // True when the framework serves /api/mcp itself; a tokenless call there then
  // answers 401 instead of running as anonymous.
  readonly mcpRouteMounted?: boolean;
  // Consulted after tenantId is resolved (JWT/PAT/anonymous). Returns 410
  // when the tenant is in teardown (destroyRequested/destroying/destroyed).
  // cancel-destruction is exempt while status=destroyRequested.
  readonly resolveTenantLifecycleStatus?: TenantLifecycleStatusResolver;
  // Normalized auth.allowedOrigins. A cookie from an origin outside this set
  // is dropped BEFORE jwt.verify — treated as if no cookie was sent — and
  // falls through to the anonymousAccess flow instead of the 403 the
  // sibling originMiddleware would give: a public status page's
  // session cookie, set on the base domain, reaches every tenant subdomain
  // even though those pages only ever make anonymous queries). Only
  // meaningful together with anonymousAccess.
  readonly foreignCookieOrigins?: ReadonlySet<string>;
  // True for handler QNs declared `tenantlessAnonymous`. Consulted only where
  // an anonymous single `POST /api/write` or `POST /api/query` would otherwise
  // get tenant_required; a hit lets it run as the anonymous visitor under
  // SYSTEM_TENANT_ID.
  readonly isTenantlessAnonymousHandler?: IsTenantlessAnonymousHandler;
};

const TENANTLESS_ENTRY_KIND_BY_PATH: ReadonlyMap<string, TenantlessEntryKind> = new Map([
  [`/api${Routes.write}`, "write"],
  [`/api${Routes.query}`, "query"],
]);

// Resolves the tenant for an unauthenticated request. Returns null when no
// tenant can be determined — the middleware rejects with 400 instead of
// silently falling through. Throw only on infrastructure failures (DB down,
// cache broken) — those surface as 500. "Subdomain unknown" is null, not
// throw.
export type TenantResolver = (c: Context) => Promise<TenantId | null> | TenantId | null;

// Returns true when the tenantId names an active tenant. The middleware
// calls this after a header/cookie/resolver supplied a candidate, before
// the anonymous SessionUser is synthesised. Omit to skip the existence
// check entirely — fine for prototypes, NOT for production multi-tenant
// deployments where a caller could otherwise probe arbitrary ids.
export type TenantExists = (tenantId: TenantId) => Promise<boolean> | boolean;

// App-facing anonymous-access config. tenantResolver / tenantExists
// / resolverTrust come from auth-foundation providers (EXT_TENANT_RESOLVER /
// EXT_TENANT_EXISTENCE), resolved at boot into AnonymousAccessResolved.
//
// Single-tenant shortcut: when defaultTenantId is set, the server runs in
// **locked** mode (client must agree or get tenant_mismatch).
export type AnonymousAccessConfig = {
  readonly defaultTenantId?: TenantId;
};

// Runtime config consumed by authMiddleware after boot merges registry
// providers onto the app-facing AnonymousAccessConfig.
export type AnonymousAccessResolved = AnonymousAccessConfig & {
  readonly tenantResolver?: TenantResolver;
  readonly tenantExists?: TenantExists;
  readonly resolverTrust?: "authoritative" | "fallback-only";
};

// Where the candidate tenant came from. Drives the validation policy:
//   - header / cookie / resolver: untrusted, must pass tenantExists if set.
//   - default: trusted (configured at boot), no per-request check.
//   - tenantless: SYSTEM_TENANT_ID for a flagged handler, no tenant to check.
type TenantSource = "header" | "cookie" | "resolver" | "default" | "tenantless";

// Error-body shape matches the UnprocessableError/AccessDeniedError on the
// dispatcher path — clients parse `{error: {code, httpStatus, message,
// i18nKey, details?}}` everywhere, not a second middleware-only shape.
// All middleware rejects (missing/invalid/ambiguous token, session state,
// csrf mismatch) route through this helper so one parser covers the lot.
export type MiddlewareRejectCode =
  | "missing_token"
  | "invalid_token"
  | "ambiguous_auth"
  | "session_invalid"
  | "tenant_required"
  | "tenant_not_found"
  | "tenant_mismatch"
  | "invalid_tenant_format"
  | "tenant_unavailable"
  | "claims_unavailable";

function middlewareReject(
  c: Context,
  opts: {
    code: MiddlewareRejectCode;
    status: 400 | 401 | 403 | 404 | 410 | 503;
    message: string;
    i18nKey: string;
    details?: Record<string, unknown>;
  },
): Response {
  return c.json(
    {
      error: {
        code: opts.code,
        httpStatus: opts.status,
        message: opts.message,
        i18nKey: opts.i18nKey,
        ...(opts.details ? { details: opts.details } : {}),
      },
    },
    opts.status,
  );
}

function sessionInvalidRejection(reason: AuthSessionStatus | "no_sid"): RejectArgs {
  return {
    code: "session_invalid",
    status: 401,
    message: `session ${reason}`,
    i18nKey: "auth.errors.sessionInvalid",
    details: { reason },
  };
}

const INVALID_TOKEN_REJECTION: RejectArgs = {
  code: "invalid_token",
  status: 401,
  message: "token verification failed",
  i18nKey: "auth.errors.invalidToken",
};

// A stale auth cookie (revoked session, rotated signing key) must not lock the
// browser out of public handlers until the cookie expires, so with
// anonymousAccess on the request continues anonymously and protected handlers
// answer 401 unauthenticated in the dispatcher. Bearer clients own their header
// and keep the explicit reject; /api/auth/* keeps it for the same reason as the
// missing-token branch.
function isStaleCookieDowngradable(
  c: Context,
  transport: AuthTransport,
  anonymousAccess: AnonymousAccessResolved | undefined,
): anonymousAccess is AnonymousAccessResolved {
  return (
    transport === "cookie" && anonymousAccess !== undefined && !c.req.path.startsWith("/api/auth/")
  );
}

// Extract the JWT from either the auth cookie (web) or the
// Authorization Bearer header (native / server-to-server). The two paths
// are mutually exclusive: if both are present the request is rejected with
// `ambiguous_auth` to prevent a confused-deputy bug where a server-bug
// could authenticate via one transport while the other sat there ignored.
// Note: this is NOT a CSRF control — Bearer-only clients are already safe
// because browsers can't set Authorization headers cross-origin. The reject
// exists so future middleware authors can't accidentally mix transports.
//
// Duplicate auth/csrf cookie names make the cookie transport untrustworthy:
// the request is treated as carrying no cookie and every variant is expired,
// so the browser recovers with a fresh login instead of staying stuck.
function extractToken(
  c: Context,
): { token: string; transport: AuthTransport } | { error: "both" | "missing" } {
  const sessionCookies = getSessionCookies(c);
  let cookieToken: string | undefined;
  if (hasDuplicateSessionCookie(c, sessionCookies.names)) {
    clearSessionCookies(c, sessionCookies);
  } else {
    cookieToken = getCookie(c, sessionCookies.names.auth);
  }
  const header = c.req.header("Authorization");
  const bearerToken = header?.startsWith("Bearer ") ? header.slice(7) : undefined;

  if (cookieToken && bearerToken) return { error: "both" };
  if (cookieToken) return { token: cookieToken, transport: "cookie" };
  if (bearerToken) return { token: bearerToken, transport: "bearer" };
  return { error: "missing" };
}

// Best-effort for public routes that only want to attribute the log line: a bad or absent token is ignored.
export async function identifyOptionalSession(c: Context, jwt: JwtHelper): Promise<void> {
  const extracted = extractToken(c);
  // skip: without a token the report stays anonymous
  if ("error" in extracted) return;
  try {
    const payload = await jwt.verify(extracted.token);
    setRequestIdentity({ tenantId: payload.tenantId, userId: payload.sub });
  } catch {
    // skip: an unverifiable token only means the report stays anonymous
  }
}

export function authMiddleware(jwt: JwtHelper, options: AuthMiddlewareOptions = {}) {
  const {
    sessionChecker,
    anonymousAccess,
    mcpRouteMounted = false,
    tokenVerifier,
    resolveTenantLifecycleStatus,
    foreignCookieOrigins,
    isTenantlessAnonymousHandler,
  } = options;

  // Fail loud at boot, not silently at request time: a tenantResolver
  // without a declared resolverTrust is an ambiguous trust decision no
  // sane default can make on the app's behalf (see AnonymousAccessConfig).
  if (anonymousAccess?.tenantResolver && anonymousAccess.resolverTrust === undefined) {
    throw new Error(
      "authMiddleware: anonymousAccess.tenantResolver is set without resolverTrust — " +
        'declare "authoritative" (resolver wins over client header/cookie) or ' +
        '"fallback-only" (client wins, resolver is a last resort).',
    );
  }

  const anonymousExtras = { isTenantlessAnonymousHandler };

  return async (c: Context, next: Next) => {
    const extracted = extractToken(c);
    if ("error" in extracted) {
      if (extracted.error === "both") {
        return middlewareReject(c, {
          code: "ambiguous_auth",
          status: 400,
          message: "cookie and bearer transport presented simultaneously",
          i18nKey: "auth.errors.ambiguousAuth",
        });
      }
      // No JWT → either fall through as anonymous (when the server opts in)
      // or reject with 401 (preserving the pre-anonymous default).
      //
      // Special case for auth routes: `/api/auth/*` paths that are NOT in
      // PUBLIC_API_PATHS (tenants, switch-tenant, logout) require a JWT —
      // but not tenant resolution. If they went through handleAnonymous,
      // resolveTenant would throw 400 tenant_required when no tenant is
      // declared. That would be the wrong diagnosis: the problem is missing
      // authentication, not a missing tenant. Therefore, return 401 here
      // without entering the anonymous-tenant flow.
      if (anonymousAccess) {
        if (isSessionRequiredApiPath(c.req.path, mcpRouteMounted)) {
          return middlewareReject(c, {
            code: "missing_token",
            status: 401,
            message: "no auth cookie or bearer token",
            i18nKey: "auth.errors.missingToken",
          });
        }
        return await handleAnonymous(
          c,
          anonymousAccess,
          next,
          resolveTenantLifecycleStatus,
          anonymousExtras,
        );
      }
      return middlewareReject(c, {
        code: "missing_token",
        status: 401,
        message: "no auth cookie or bearer token",
        i18nKey: "auth.errors.missingToken",
      });
    }
    const { token, transport } = extracted;

    // A foreign-origin cookie is noise, not an authentication attempt worth
    // verifying — drop it before jwt.verify, the token is never read. Auth
    // routes are excluded (same reasoning as the missing-token branch above):
    // logout must still see the real auth state, not be silently downgraded.
    if (
      transport === "cookie" &&
      anonymousAccess &&
      !c.req.path.startsWith("/api/auth/") &&
      foreignCookieOrigins &&
      isForeignCookieOrigin(c, foreignCookieOrigins)
    ) {
      return await handleAnonymous(
        c,
        anonymousAccess,
        next,
        resolveTenantLifecycleStatus,
        anonymousExtras,
      );
    }

    // Generic bearer-verifier path: try the wired tokenVerifier (PAT, future
    // JWT-provider, ...) BEFORE jwt.verify. A hit short-circuits the JWT path
    // entirely; a miss (null — no provider's shape matched, or the matching
    // provider rejected the token) falls through to the normal JWT flow below,
    // which rejects it uniformly as invalid_token. Cookie transport is never
    // routed here (the browser holds the JWT).
    if (tokenVerifier && transport === "bearer") {
      const verifiedUser = await tokenVerifier(token);
      if (verifiedUser) {
        return await handleVerifiedBearerUser(c, verifiedUser, next, resolveTenantLifecycleStatus);
      }
    }

    const rejectInvalidCredential = async (
      rejection: RejectArgs,
    ): Promise<Response | undefined> => {
      if (isStaleCookieDowngradable(c, transport, anonymousAccess)) {
        c.set(STALE_CREDENTIAL_KEY, rejection.code);
        return await handleAnonymous(c, anonymousAccess, next, resolveTenantLifecycleStatus, {
          staleCredential: { rejectionIfTenantUnresolved: rejection },
          isTenantlessAnonymousHandler,
        });
      }
      return middlewareReject(c, rejection);
    };

    let payload: Awaited<ReturnType<JwtHelper["verify"]>>;
    try {
      payload = await jwt.verify(token);
    } catch {
      return await rejectInvalidCredential(INVALID_TOKEN_REJECTION);
    }

    // Session liveness check — only when both a checker is wired AND the
    // token carries a sid.
    // A checker wired without a sid on the token means the token predates
    // session tracking (or the JWT was forged) — reject.
    let derivedRoles: readonly string[] | undefined;
    if (sessionChecker) {
      if (payload.jti) {
        const result = await sessionChecker(payload.jti, payload.sub);
        const status = sessionCheckStatus(result);
        if (status !== "live") {
          return await rejectInvalidCredential(sessionInvalidRejection(status));
        }
        if (typeof result === "object") {
          derivedRoles = result.roles;
        }
      } else {
        return await rejectInvalidCredential(sessionInvalidRejection("no_sid"));
      }
    }

    // Tenant-mismatch guard: if the caller sends BOTH a JWT (carrying a
    // signed tenantId) AND an X-Tenant header pointing at a different tenant,
    // reject loudly. JWT always wins on the wire, so silent ignore would let
    // a confused client believe it's hitting tenantB while it's actually on
    // tenantA. Same defensive stance as ambiguous_auth (cookie + bearer).
    const headerTenant = c.req.header(TENANT_HEADER_NAME);
    if (headerTenant !== undefined && headerTenant !== payload.tenantId) {
      return middlewareReject(c, {
        code: "tenant_mismatch",
        status: 400,
        message: "JWT tenantId and X-Tenant header disagree",
        i18nKey: "auth.errors.tenantMismatch",
        details: { jwtTenantId: payload.tenantId },
      });
    }

    const user: SessionUser = {
      id: payload.sub,
      tenantId: payload.tenantId,
      roles: derivedRoles ?? payload.roles,
      ...(payload.timezone ? { timezone: payload.timezone } : {}),
      ...(payload.locale ? { locale: payload.locale } : {}),
      ...(payload.claims ? { claims: payload.claims } : {}),
      ...(payload.jti ? { sid: payload.jti } : {}),
      ...(payload.auth_time !== undefined ? { signedInAt: payload.auth_time } : {}),
      ...(payload.sign_in_method !== undefined ? { signInMethod: payload.sign_in_method } : {}),
    };
    const lifecycleReject = await rejectIfTenantTeardown(
      c,
      payload.tenantId,
      resolveTenantLifecycleStatus,
    );
    if (lifecycleReject) return lifecycleReject;
    c.set(USER_KEY, user);
    setRequestIdentity({ tenantId: user.tenantId, userId: user.id });
    setRequestChannel("ui");
    c.set(AUTH_TRANSPORT_KEY, transport);
    if (payload.exp !== undefined) c.set(AUTH_TOKEN_EXPIRY_KEY, payload.exp);
    await next();
  };
}

export function getUser(c: Context): SessionUser {
  // @cast-boundary engine-bridge — Hono context.get returns unknown
  return c.get(USER_KEY) as SessionUser;
}

export function getAuthTransport(c: Context): AuthTransport | undefined {
  // @cast-boundary engine-bridge — Hono context.get returns unknown
  return c.get(AUTH_TRANSPORT_KEY) as AuthTransport | undefined;
}

/** Rejection code of the stale auth cookie this request was downgraded to anonymous from; undefined otherwise. */
export function getStaleCredentialCode(c: Context): string | undefined {
  const code: unknown = c.get(STALE_CREDENTIAL_KEY);
  return typeof code === "string" ? code : undefined;
}

/** JWT `exp` (epoch seconds) of the request's token; undefined for anonymous and verified-bearer (PAT) callers. */
export function getAuthTokenExpiry(c: Context): number | undefined {
  // @cast-boundary engine-bridge — Hono context.get returns unknown
  return c.get(AUTH_TOKEN_EXPIRY_KEY) as number | undefined;
}

function hasClaims(user: SessionUser): boolean {
  return user.claims !== undefined && Object.keys(user.claims).length > 0;
}

/**
 * Attaches the owner's auth claims to a request the tokenVerifier authenticated, live and
 * uncached, so a token reads what its owner sees in the UI (ownership rules over claims).
 * Register it after every guard that can reject a token request (tenant state, route
 * scoping, rate limit): a rejected request must not cost the claim hooks. Sessions and
 * anonymous callers never reach the resolver; claims the verifier already set are kept. A
 * resolver that throws ends the request with 503, so it can be repeated.
 */
export function tokenClaimsMiddleware(resolveAuthClaims: AuthClaimsResolver): MiddlewareHandler {
  return async (c, next) => {
    const user: SessionUser | undefined = getUser(c);
    if (
      c.get(TOKEN_VERIFIED_KEY) === true &&
      c.get(TOKEN_CLAIMS_RESOLVED_KEY) !== true &&
      user &&
      !hasClaims(user)
    ) {
      // A route that sits behind this guard twice must not run the hooks twice, even when
      // the first run found no claims.
      c.set(TOKEN_CLAIMS_RESOLVED_KEY, true);
      let claims: Record<string, unknown>;
      try {
        // The hooks answer for the owner as at login: the token's own scopes must not decide
        // whether a lookup handler behind a claim is reachable.
        const { pat: _pat, ...owner } = user;
        claims = await resolveAuthClaims(owner);
      } catch (error) {
        // Never answer from a smaller claim set: rows an ownership rule hides without the claim
        // would read as "nothing there". Logged here because the resolver only sees hook failures
        // and its logger is optional.
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        createFallbackLogger("api").error("token claims unavailable", {
          requestId: requestContext.get()?.requestId,
          message: scrubLogText(String(error)),
          cause: scrubLogText(String(cause)),
        });
        return middlewareReject(c, {
          code: "claims_unavailable",
          status: 503,
          message: "the caller's access could not be determined right now, try again",
          i18nKey: "auth.errors.claimsUnavailable",
        });
      }
      if (Object.keys(claims).length > 0) c.set(USER_KEY, { ...user, claims });
    }
    await next();
  };
}

// Verified-bearer request flow. `user` was already resolved by the wired
// tokenVerifier (PAT today, future JWT-provider). Apply the same
// X-Tenant-mismatch guard as the JWT path before continuing. Structured like
// handleAnonymous so authMiddleware stays flat.
async function handleVerifiedBearerUser(
  c: Context,
  user: SessionUser,
  next: Next,
  resolveTenantLifecycleStatus?: TenantLifecycleStatusResolver,
): Promise<Response | undefined> {
  // The token carries its own tenant; an X-Tenant header pointing elsewhere is
  // a confused client — reject loudly, same stance as the JWT path.
  const headerTenant = c.req.header(TENANT_HEADER_NAME);
  if (headerTenant !== undefined && headerTenant !== user.tenantId) {
    return middlewareReject(c, {
      code: "tenant_mismatch",
      status: 400,
      message: "token tenantId and X-Tenant header disagree",
      i18nKey: "auth.errors.tenantMismatch",
      details: { tokenTenantId: user.tenantId },
    });
  }
  c.set(USER_KEY, user);
  setRequestIdentity({ tenantId: user.tenantId, userId: user.id });
  setRequestChannel("api", user.pat?.tokenId);
  c.set(AUTH_TRANSPORT_KEY, "bearer");
  const lifecycleReject = await rejectIfTenantTeardown(
    c,
    user.tenantId,
    resolveTenantLifecycleStatus,
  );
  if (lifecycleReject) return lifecycleReject;
  c.set(TOKEN_VERIFIED_KEY, true);
  await next();
  // skip: verified-bearer path completed — next() ran; explicit return keeps
  // the Response|undefined union honest (same as handleAnonymous).
  return;
}

// Anonymous request flow. Steps:
//   1. Read raw client-supplied tenant from X-Tenant header / cookie.
//   2. Validate format (UUID-shape) — junk strings get 400 right here.
//   3. Pick the authoritative tenant:
//        - defaultTenantId set: locked single-tenant mode. A client tenant
//          that disagrees with default → 400 tenant_mismatch. Otherwise
//          default wins.
//        - else: client tenant > resolver(req). No tenant at all → 400.
//   4. For non-default sources, run tenantExists if configured → 404.
//   5. Synthesise the anonymous SessionUser. The transport flag stays unset
//      so csrf-middleware skips the double-submit check (no auth-cookie ⇒
//      no CSRF vector to defend against).
async function handleAnonymous(
  c: Context,
  config: AnonymousAccessResolved,
  next: Next,
  resolveTenantLifecycleStatus?: TenantLifecycleStatusResolver,
  extras: {
    readonly staleCredential?: { readonly rejectionIfTenantUnresolved: RejectArgs };
    readonly isTenantlessAnonymousHandler?: IsTenantlessAnonymousHandler;
  } = {},
): Promise<Response | undefined> {
  const { staleCredential, isTenantlessAnonymousHandler } = extras;
  // A downgraded stale credential whose anonymous tenant can't be resolved or
  // is torn down answers with the credential's own 401: a tenant error would
  // hide the session end from the client.
  const rejectTenant = (tenantError: RejectArgs): Response =>
    middlewareReject(c, staleCredential?.rejectionIfTenantUnresolved ?? tenantError);

  // Step 1+2: parse client-supplied tenant. Reject malformed values before
  // they touch any downstream consumer (DB, cache, audit row).
  const headerRaw = c.req.header(TENANT_HEADER_NAME);
  const cookieRaw = getCookie(c, getSessionCookies(c).names.tenant);

  const headerCheck = parseClientTenant(headerRaw, "X-Tenant header");
  if (headerCheck.error) return rejectTenant(headerCheck.error);
  const cookieCheck = parseClientTenant(cookieRaw, "kumiko_tenant cookie");
  if (cookieCheck.error) return rejectTenant(cookieCheck.error);

  // Step 3: pick the authoritative tenant.
  const resolved = await resolveClientTenants(
    c,
    config,
    { header: headerCheck.tenantId ?? null, cookie: cookieCheck.tenantId ?? null },
    { staleCredential: staleCredential !== undefined, isTenantlessAnonymousHandler },
  );
  if ("error" in resolved) return rejectTenant(resolved.error);

  // Step 4: existence check for untrusted sources.
  if (resolved.source !== "default" && resolved.source !== "tenantless" && config.tenantExists) {
    const exists = await config.tenantExists(resolved.tenantId);
    if (!exists) {
      return rejectTenant({
        code: "tenant_not_found",
        status: 404,
        message: `tenant "${resolved.tenantId}" does not exist`,
        i18nKey: "auth.errors.tenantNotFound",
        details: { tenantId: resolved.tenantId },
      });
    }
  }

  // Step 5: synthesise + continue. SYSTEM_TENANT_ID is no lifecycle-managed tenant.
  const lifecycleReject =
    resolved.source === "tenantless"
      ? undefined
      : await rejectIfTenantTeardown(c, resolved.tenantId, resolveTenantLifecycleStatus);
  if (lifecycleReject) {
    return staleCredential
      ? middlewareReject(c, staleCredential.rejectionIfTenantUnresolved)
      : lifecycleReject;
  }
  c.set(USER_KEY, createAnonymousUser(resolved.tenantId));
  setRequestChannel("ui");
  await next();
  // skip: anonymous path completed — Hono middleware contract returns void
  // when next() ran; explicit return makes the union return-type honest.
  return;
}

type ClientTenant = { readonly id: TenantId; readonly source: "header" | "cookie" };

type TenantlessExemption = {
  readonly staleCredential: boolean;
  readonly isTenantlessAnonymousHandler: IsTenantlessAnonymousHandler | undefined;
};

// The header wins over the cookie. A page kept open after its session ended still names that
// session's tenant; its sign-in window must load all the same, even when that tenant is gone, so for
// a stale credential a flagged query is answered as if the header were not there.
async function resolveClientTenants(
  c: Context,
  config: AnonymousAccessResolved,
  named: { readonly header: TenantId | null; readonly cookie: TenantId | null },
  tenantless: TenantlessExemption,
): Promise<ResolvedTenant | ResolveError> {
  const { staleCredential, isTenantlessAnonymousHandler } = tenantless;
  const ignoresHeader =
    named.header !== null &&
    staleCredential &&
    isTenantlessAnonymousHandler !== undefined &&
    (await isFlaggedTenantlessEntry(c, isTenantlessAnonymousHandler, staleCredential));
  const header = ignoresHeader ? null : named.header;
  const clientTenant: ClientTenant | null =
    header !== null
      ? { id: header, source: "header" }
      : named.cookie !== null
        ? { id: named.cookie, source: "cookie" }
        : null;
  return resolveTenantOrTenantless(c, config, clientTenant, tenantless);
}

// Queries have no route gate like assertWriteEntryAllowed: apps booted with
// defaultTenantId: SYSTEM_TENANT_ID run every anonymous query under the system
// tenant on purpose, so only this middleware tells the flagged ones apart.
// The exemption applies only where resolveTenant answers tenant_required:
// never on tenant_mismatch, never when the client named a tenant via X-Tenant
// (resolveClientTenants drops that header for a dead session beforehand),
// never for a downgraded stale credential, except a flagged query: it only reads,
// and flagged means it reads no tenant data, so a sign-in page whose session just
// expired keeps working on the apex. A junk cookie gains nothing the same request
// without a cookie would not get. The write exemption stays closed. An ambient tenant cookie does not
// block it: tenant_required with a client tenant only happens when an
// authoritative resolver stayed silent, and that path ignores the cookie
// anyway, so a customer who also uses the app on this host can still cancel.
async function resolveTenantOrTenantless(
  c: Context,
  config: AnonymousAccessResolved,
  clientTenant: ClientTenant | null,
  tenantless: TenantlessExemption,
): Promise<ResolvedTenant | ResolveError> {
  const resolved = await resolveTenant(c, config, clientTenant);
  const { isTenantlessAnonymousHandler } = tenantless;
  if (
    "error" in resolved &&
    resolved.error.code === "tenant_required" &&
    clientTenant?.source !== "header" &&
    isTenantlessAnonymousHandler !== undefined &&
    (await isFlaggedTenantlessEntry(c, isTenantlessAnonymousHandler, tenantless.staleCredential))
  ) {
    return { tenantId: SYSTEM_TENANT_ID, source: "tenantless" };
  }
  return resolved;
}

// Body peek for the tenantless exemption: only a single POST /api/write or
// /api/query qualifies, never /api/batch or /api/query-batch. Parsing the clone
// leaves the body intact for the dispatcher; the body-size limit already ran upstream.
async function isFlaggedTenantlessEntry(
  c: Context,
  isTenantlessAnonymousHandler: IsTenantlessAnonymousHandler,
  staleCredential: boolean,
): Promise<boolean> {
  const kind = TENANTLESS_ENTRY_KIND_BY_PATH.get(c.req.path);
  if (c.req.method !== "POST" || kind === undefined) return false;
  if (staleCredential && kind !== "query") return false;
  try {
    const body: unknown = await c.req.raw.clone().json();
    return (
      typeof body === "object" &&
      body !== null &&
      "type" in body &&
      typeof body.type === "string" &&
      isTenantlessAnonymousHandler(kind, body.type)
    );
  } catch {
    return false;
  }
}

// Validates an X-Tenant / cookie value against the tenantId format. Returns
// `{tenantId: null}` when absent, `{tenantId: TenantId}` when valid, or
// `{error: …}` when the value is non-empty junk (so the caller can return
// 400 instead of silently treating it as "no tenant supplied").
function parseClientTenant(
  raw: string | undefined,
  source: string,
): { tenantId: TenantId | null; error?: never } | { tenantId?: never; error: RejectArgs } {
  if (raw === undefined || raw === "") return { tenantId: null };
  const parsed = parseTenantId(raw);
  if (parsed === null) {
    return {
      error: {
        code: "invalid_tenant_format",
        status: 400,
        message: `${source} is not a valid tenant id`,
        i18nKey: "auth.errors.invalidTenantFormat",
        details: { source },
      },
    };
  }
  return { tenantId: parsed };
}

type ResolvedTenant = { tenantId: TenantId; source: TenantSource };
type ResolveError = { error: RejectArgs };

// Implements the "client tenant vs default" precedence. Single-tenant mode
// (defaultTenantId set) is **locked**: the client either agrees with the
// default or gets tenant_mismatch — defending the deployment from confused
// clients that think they're talking to a different installation.
async function resolveTenant(
  c: Context,
  config: AnonymousAccessResolved,
  clientTenant: ClientTenant | null,
): Promise<ResolvedTenant | ResolveError> {
  if (config.defaultTenantId !== undefined) {
    return resolveAgainstDefault(config.defaultTenantId, clientTenant);
  }
  if (config.tenantResolver && config.resolverTrust === "authoritative") {
    return await resolveWithAuthoritativeResolver(c, config.tenantResolver, clientTenant);
  }
  return await resolveWithClientPrecedence(c, config.tenantResolver, clientTenant);
}

// Locked single-tenant mode: the client either agrees with the default or
// gets tenant_mismatch — defending the deployment from confused clients
// that think they're talking to a different installation.
function resolveAgainstDefault(
  defaultTenantId: TenantId,
  clientTenant: ClientTenant | null,
): ResolvedTenant | ResolveError {
  if (clientTenant && clientTenant.id !== defaultTenantId) {
    return {
      error: {
        code: "tenant_mismatch",
        status: 400,
        message: `${clientTenant.source} tenant disagrees with server default`,
        i18nKey: "auth.errors.tenantMismatch",
        details: { clientTenantId: clientTenant.id, defaultTenantId },
      },
    };
  }
  return { tenantId: defaultTenantId, source: "default" };
}

// resolverTrust: "authoritative" — the resolver is trusted over the client.
// A client-supplied tenant that disagrees is rejected, never used to
// override the resolver's answer. Falls back to the client tenant only
// when the resolver itself has no opinion (unrecognised host).
async function resolveWithAuthoritativeResolver(
  c: Context,
  tenantResolver: TenantResolver,
  clientTenant: ClientTenant | null,
): Promise<ResolvedTenant | ResolveError> {
  const resolved = await tenantResolver(c);
  if (resolved !== null && resolved !== undefined) {
    // A cookie is ambient state (possibly apex-scoped, left over from another
    // tenant's subdomain); only an explicit header counts as a conflicting claim.
    if (clientTenant && clientTenant.source === "header" && clientTenant.id !== resolved) {
      return {
        error: {
          code: "tenant_mismatch",
          status: 400,
          message: "header tenant disagrees with resolved tenant",
          i18nKey: "auth.errors.tenantMismatch",
          details: { clientTenantId: clientTenant.id, resolvedTenantId: resolved },
        },
      };
    }
    return { tenantId: resolved, source: "resolver" };
  }
  // Resolver had no opinion (unrecognised host) — do NOT fall back to the
  // client-supplied tenant here. That would let an unrecognised-host
  // request pick its own tenant via X-Tenant, the exact override this mode
  // exists to prevent; it's just reached through "unknown host" instead of
  // "known host, disagreeing header". Authoritative means the resolver's
  // silence is final, not a delegation back to the client.
  return tenantRequiredError();
}

// resolverTrust: "fallback-only" (or no resolver at all) — client tenant
// wins outright; the resolver only runs as a last resort when neither
// header nor cookie supplied a value.
async function resolveWithClientPrecedence(
  c: Context,
  tenantResolver: TenantResolver | undefined,
  clientTenant: ClientTenant | null,
): Promise<ResolvedTenant | ResolveError> {
  if (clientTenant) {
    return { tenantId: clientTenant.id, source: clientTenant.source };
  }
  if (tenantResolver) {
    const resolved = await tenantResolver(c);
    if (resolved !== null && resolved !== undefined) {
      return { tenantId: resolved, source: "resolver" };
    }
  }
  return tenantRequiredError();
}

function tenantRequiredError(): ResolveError {
  return {
    error: {
      code: "tenant_required",
      status: 400,
      message:
        "anonymous access requires a tenant (X-Tenant header, kumiko_tenant cookie, or server-side resolver)",
      i18nKey: "auth.errors.tenantRequired",
    },
  };
}

type RejectArgs = {
  code: MiddlewareRejectCode;
  status: 400 | 401 | 403 | 404 | 410;
  message: string;
  i18nKey: string;
  details?: Record<string, unknown>;
};

const TENANT_LIFECYCLE_CANCEL_QN = "tenant-lifecycle:write:cancel-destruction";

async function requestsCancelDestruction(c: Context): Promise<boolean> {
  if (c.req.method !== "POST") return false;
  try {
    const path = c.req.path;
    const body: unknown = await c.req.raw.clone().json();
    if (path === "/api/write") {
      return propertyOf(body, "type") === TENANT_LIFECYCLE_CANCEL_QN;
    }
    if (path === "/api/batch") {
      const commands = propertyOf(body, "commands");
      // every(), not some(): a batch mixing the cancel command with other
      // writes must NOT wave the whole batch through the teardown gate —
      // only a batch consisting solely of cancel-destruction is exempt.
      return (
        Array.isArray(commands) &&
        commands.length > 0 &&
        commands.every((command) => propertyOf(command, "type") === TENANT_LIFECYCLE_CANCEL_QN)
      );
    }
  } catch {
    return false;
  }
  return false;
}

// The teardown status the HTTP guard rejects on, shared with the WebSocket
// revalidator so both agree on what "tenant unavailable" means.
export async function resolveTenantTeardownStatus(
  tenantId: TenantId,
  resolveTenantLifecycleStatus: TenantLifecycleStatusResolver | undefined,
): Promise<string | undefined> {
  if (!resolveTenantLifecycleStatus) return undefined;
  const lifecycle = await resolveTenantLifecycleStatus(tenantId);
  return lifecycle && TENANT_TEARDOWN_STATUSES.has(lifecycle.status) ? lifecycle.status : undefined;
}

async function rejectIfTenantTeardown(
  c: Context,
  tenantId: TenantId,
  resolveTenantLifecycleStatus: TenantLifecycleStatusResolver | undefined,
): Promise<Response | undefined> {
  const status = await resolveTenantTeardownStatus(tenantId, resolveTenantLifecycleStatus);
  if (status === undefined) return undefined;
  if (status === "destroyRequested" && (await requestsCancelDestruction(c))) {
    return undefined;
  }
  return middlewareReject(c, {
    code: "tenant_unavailable",
    status: 410,
    message: `tenant "${tenantId}" is unavailable (${status})`,
    i18nKey: "auth.errors.tenantUnavailable",
    details: { tenantId, status },
  });
}
