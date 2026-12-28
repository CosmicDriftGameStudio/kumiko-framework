// HTTP route definition — feature-declared HTTP endpoints outside
// the /api/write|query|batch pipeline. Use case: RSS/Atom feeds, OpenAPI
// specs, OG image generators, webhook receivers — anything where the
// feature author controls the wire format themselves.
//
// Pattern symmetric to r.queryHandler / r.writeHandler: definition as
// part of the feature (not the app bootstrapping). Multi-tenant support
// becomes trivial because tenant context is picked up via host resolution.
//
// Escape-hatch stays: runProdApp.extraRoutes (declarative list with
// `entry` tier) for hand-rolled routes that have nothing to do with a
// feature (e.g. platform-specific static-serving logic).

import type { Context } from "hono";
import type { ContractQuery, ContractWrite } from "./handler-contract.ts";
import type { RateLimitOption } from "./handlers.ts";
import type { TenantId } from "./identifiers.ts";

/** Subset of HTTP methods actively supported. Hono supports all methods,
 *  but these are the only ones a feature author is expected to declare. */
export type HttpRouteMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

/** Dependencies provided to the handler by the framework. The app can be
 *  called directly (`deps.app.fetch(...)` for internal calls), or data can
 *  be fetched through the dispatcher. There is no db or redis handle: data
 *  comes through `systemQuery` or `app.fetch`, and the request's tenant comes
 *  from `hostTenantId`.
 *
 *  Hono typing: `Context<any, any>` is used because Hono's type-parameter
 *  setup is only relevant internally. The concrete Hono app is assigned
 *  during boot. */
export type HttpRouteHandlerDeps = {
  /** The Hono app — the handler can use app.fetch(...) to call internal routes
   *  (e.g. /api/query with the full auth/anonymous chain). */
  // biome-ignore lint/suspicious/noExplicitAny: Hono's generic parameter is invisible at the framework boundary
  readonly app: import("hono").Hono<any, any>;
  /** Run a query handler in-process, forcing a SPECIFIC tenant — WITHOUT
   *  going through the public /api/query HTTP layer (no header parsing, no
   *  anonymousAccess tenant resolution). The synthesized caller carries
   *  anonymous-level access ONLY (same role a real anonymous request would
   *  have, no more) — the primitive forces the tenant, not the privilege
   *  level, so it stays safe to call from any `anonymous: true` route
   *  without risking a field-level disclosure a real anonymous caller
   *  couldn't already get. Use this whenever the route needs a tenant
   *  other than the one the request resolves to (e.g. always
   *  SYSTEM_TENANT_ID regardless of the visited host) — spoofing that via
   *  an internal X-Tenant header on `app.fetch(...)` is indistinguishable
   *  from an external client and gets rejected by resolverTrust:
   *  "authoritative" anonymousAccess configs (see auth-middleware.ts). */
  readonly systemQuery: ContractQuery<[tenantId: import("./identifiers.ts").TenantId]>;
  /** Write or query a handler in-process as the tenant's system user (only on a route with
   *  `systemDispatch`, and only the handlers it allows) or as the request's session user; see
   *  {@link HttpRouteDispatch}. */
  readonly dispatch: HttpRouteDispatch;
  /** The tenant the server's own anonymous host resolution maps this request to:
   *  `anonymousAccess.defaultTenantId`, else the registered tenant resolver (e.g.
   *  host-routing) checked against `tenantExists`; null when it maps to none.
   *  X-Tenant and the tenant cookie are never read, so a visitor cannot pick the
   *  tenant of a public page. */
  readonly hostTenantId: () => Promise<import("./identifiers.ts").TenantId | null>;
  /** Caller IP resolved via the server's configured, trustedProxyHops-aware
   *  resolver (same one requestIdMiddleware uses for `/api/*`) — a route
   *  handler needing the caller's IP (rate limiting, audit) should read
   *  this instead of parsing X-Forwarded-For itself, which trusts
   *  whichever hop count the deployment actually has in front of it. */
  readonly clientIp: string;
};

/** Who an in-process `deps.dispatch` call runs as. `system` is the tenant's system user and
 *  exists only on a route that declares `systemDispatch`; it reaches only the handlers listed
 *  in `allow`, whatever their own access rule says. `session` is the signed-in user of this
 *  request and exists only on a route with `anonymous: false`. */
export type HttpRouteCaller =
  { readonly as: "system"; readonly tenantId: TenantId } | { readonly as: "session" };

/** Runs a handler in-process through the same pipeline as `/api/write` and `/api/query`
 *  (access check, validation, rate limits, one transaction, events, audit) without an HTTP
 *  round trip. The handler's own access rule decides; a caller without access gets the
 *  same refusal an HTTP caller would. */
export type HttpRouteDispatch = {
  readonly write: ContractWrite<[caller: HttpRouteCaller]>;
  readonly query: ContractQuery<[caller: HttpRouteCaller]>;
};

export type HttpRouteHandler = (
  // biome-ignore lint/suspicious/noExplicitAny: Hono Context generics are invisible at the framework boundary
  c: Context<any, any>,
  deps: HttpRouteHandlerDeps,
) => Response | Promise<Response>;

/** Same shape as a handler's `rateLimit`, restricted to the IP-keyed
 *  buckets: a route has no dispatcher identity to key on. `"ip+handler"`
 *  keeps one bucket per route ("METHOD path"), `"ip"` shares one across
 *  every route that declares it. Without Redis a route always answers. */
export type HttpRouteRateLimit = Omit<RateLimitOption, "per" | "whenUnavailable"> & {
  readonly per: "ip" | "ip+handler";
};

export function isValidHttpRouteRateLimit(
  rateLimit: Pick<HttpRouteRateLimit, "limit" | "windowSeconds">,
): boolean {
  return (
    Number.isInteger(rateLimit.limit) &&
    rateLimit.limit >= 1 &&
    Number.isInteger(rateLimit.windowSeconds) &&
    rateLimit.windowSeconds >= 1
  );
}

/** Opt-in of a route to in-process calls as the tenant's system user. Without it
 *  `deps.dispatch` refuses `{ as: "system" }`. A handler outside `allow` is refused even when
 *  its own access is open to every caller, so a route holds system rights only for the handlers
 *  it names. The use is reported like an identity switch. */
export type HttpRouteSystemDispatch = {
  /** Why this route may act as the system user; checked like an escape-hatch reason. */
  readonly reason: string;
  /** Qualified names of the write and query handlers the system caller may reach. */
  readonly allow: readonly string[];
};

export type HttpRouteDefinition = {
  /** HTTP method — mounted in Hono via app.{get,post,...}(path). */
  readonly method: HttpRouteMethod;
  /** URL path (Hono pattern, e.g. "/feed.xml" or "/og/:tenantId.png"). */
  readonly path: string;
  /** true = public, no session required. false = mounted behind the
   *  session auth chain (global IP rate limit when configured, PII
   *  ciphertext tripwire, no anonymous fallthrough, origin + CSRF guards;
   *  PATs are rejected). requestId, body limit and observability are the
   *  `/api/*` chain only. A request without a session gets 401. The
   *  handler reads the caller via getUser(c). */
  readonly anonymous: boolean;
  /** Hono handler. Receives the Hono context and framework dependencies;
   *  returns a Response synchronously or asynchronously. */
  readonly handler: HttpRouteHandler;
  /** Enforced before the route's guards through the server's rate-limit
   *  resolver (fail-open like the global L1 limiter: a limiter outage
   *  lets the request through, counted and logged). */
  readonly rateLimit?: HttpRouteRateLimit;
  /** Lets the handler call `deps.dispatch` as `{ as: "system" }`, see
   *  {@link HttpRouteSystemDispatch}. */
  readonly systemDispatch?: HttpRouteSystemDispatch;
};
