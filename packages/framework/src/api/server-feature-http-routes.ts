import type { ContractQuery } from "@cosmicdrift/kumiko-types/handler-contract";
import type { SessionUser } from "@cosmicdrift/kumiko-types/handlers";
import type {
  HttpRouteCaller,
  HttpRouteDefinition,
  HttpRouteDispatch,
  HttpRouteMethod,
  HttpRouteRateLimit,
} from "@cosmicdrift/kumiko-types/http-route";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { createAnonymousUser, createSystemUser, SYSTEM_USER_ID } from "../engine/system-user.ts";
import type { AppContext, TenantId } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { createEscapeHatchReporter } from "../observability/escape-hatch-report.ts";
import { bindContractQuery, bindContractWrite } from "../pipeline/contract-dispatch.ts";
import type { Dispatcher } from "../pipeline/dispatcher.ts";
import { httpRouteRateLimit } from "../rate-limit/index.ts";
import { assertUnreachable } from "../utils/index.ts";
import { type AnonymousAccessResolved, getUser } from "./auth-middleware.ts";
import { type ClientIpResolver, clientIpSourceFromHonoContext } from "./client-ip.ts";
import { requestContext } from "./request-context.ts";
import { buildRequestContextData } from "./request-id-middleware.ts";
import { bodyLimitForRoutePath, DEFAULT_MAX_REQUEST_BYTES } from "./route-registrars.ts";
import type { ServerWiring } from "./server-wiring.ts";

export function mountFeatureHttpRoutes(
  app: Hono,
  wiring: Pick<
    ServerWiring,
    | "options"
    | "dispatcher"
    | "clientIpResolver"
    | "rateLimitResolver"
    | "observability"
    | "context"
  >,
  sessionOnlyHttpRouteGuards: readonly MiddlewareHandler[],
): void {
  // Feature-declared HTTP routes (r.httpRoute). Mount after /api/* so /api/* always
  // takes precedence; feature routes must be outside that prefix (the boot validator
  // enforces this). deps.app is the outer app, so the handler can call /api/query
  // internally through app.fetch(...) and use the same auth path as a real HTTP call.
  // deps.systemQuery deliberately bypasses that path for routes that must enforce a
  // FIXED tenant (for example, legal-pages always uses SYSTEM_TENANT_ID), rather than
  // spoofing it through the X-Tenant header. That header looks like a normal client
  // header to anonymousAccess resolution, so resolverTrust: "authoritative" configs
  // correctly reject it as a tenant override.
  for (const feature of wiring.options.registry.features.values()) {
    for (const route of Object.values(feature.httpRoutes)) {
      mountFeatureHttpRoute(app, route, wiring, sessionOnlyHttpRouteGuards);
    }
  }
}

function mountFeatureHttpRoute(
  app: Hono,
  route: HttpRouteDefinition,
  wiring: Pick<
    ServerWiring,
    | "options"
    | "dispatcher"
    | "clientIpResolver"
    | "rateLimitResolver"
    | "observability"
    | "context"
  >,
  sessionOnlyHttpRouteGuards: readonly MiddlewareHandler[],
): void {
  const { dispatcher, clientIpResolver } = wiring;
  const honoHandler = async (c: import("hono").Context): Promise<Response> =>
    route.handler(c, {
      app,
      // createAnonymousUser, NOT createSystemUser: systemQuery's
      // synthesized user must clear the SAME access gate a real
      // anonymous visitor would, no more — regardless of the route's
      // own `anonymous` mode. The system role would ALSO satisfy that
      // gate here, but it can read fields gated to "system" that
      // "anonymous" can't (filterReadFields is a plain role-in-map
      // check) — a systemQuery caller reading a system-gated field
      // would leak it into the response. The forced tenant already
      // comes from bypassing the HTTP layer entirely; no elevated
      // role is needed or wanted on top of that.
      systemQuery: makeSystemQuery(c, dispatcher, clientIpResolver),
      dispatch: makeHttpRouteDispatch({
        c,
        dispatcher,
        clientIpResolver,
        route,
        context: wiring.context,
      }),
      hostTenantId: makeHostTenantId(c, wiring.options.anonymousAccess),
      clientIp: clientIpResolver.resolve(clientIpSourceFromHonoContext(c)),
    });
  mountHonoRoute(app, route.method, route.path, honoHandler, [
    ...buildRouteRateLimitGuards(route, wiring),
    // Every method: a DELETE may carry a body too, and a request without one passes untouched.
    ...bodyLimitForRoutePath(
      route.path,
      wiring.options.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES,
    ),
    ...(route.anonymous ? [] : sessionOnlyHttpRouteGuards),
  ]);
}

type RateLimitedRoute = {
  readonly method: HttpRouteMethod;
  readonly path: string;
  readonly rateLimit?: HttpRouteRateLimit;
};

// Without a resolver (no Redis in the context — dev/test stacks) the
// declared limit is skipped rather than failing the boot of every app
// that mounts a bundled feature whose routes carry a default limit.
export function buildRouteRateLimitGuards(
  route: RateLimitedRoute,
  wiring: Pick<ServerWiring, "clientIpResolver" | "rateLimitResolver" | "observability">,
): readonly MiddlewareHandler[] {
  const { rateLimitResolver, clientIpResolver, observability } = wiring;
  if (route.rateLimit === undefined || rateLimitResolver === undefined) return [];
  return [
    httpRouteRateLimit({
      resolver: rateLimitResolver,
      rateLimit: route.rateLimit,
      routeKey: `${route.method} ${route.path}`,
      clientIpResolver,
      meter: observability.meter,
    }),
  ];
}

// Method-switch shared by r.httpRoute and extraRoutes — one place to keep
// the two mounting paths from drifting on which Hono methods get a
// convenience-call vs. app.on().
export function mountHonoRoute(
  app: Hono,
  method: HttpRouteMethod,
  path: string,
  // biome-ignore lint/suspicious/noExplicitAny: Hono context generics are invisible at the framework boundary
  handler: (c: import("hono").Context<any, any>) => Response | Promise<Response>,
  middlewares: readonly MiddlewareHandler[] = [],
): void {
  // Guards go into the route's own handler chain, never a method-gated
  // app.use: Hono serves HEAD through the GET route with c.req.method still
  // "HEAD", so a `method === c.req.method` gate would skip them for HEAD.
  if (middlewares.length > 0) {
    // [path]: only Hono's array-path overload accepts a variable-length handler spread.
    app.on(method, [path], ...middlewares, handler);
    // skip: guarded route already mounted with its guard chain
    return;
  }
  switch (method) {
    case "GET":
      app.get(path, handler);
      break;
    case "POST":
      app.post(path, handler);
      break;
    case "PUT":
      app.put(path, handler);
      break;
    case "PATCH":
      app.patch(path, handler);
      break;
    case "DELETE":
      app.delete(path, handler);
      break;
    case "OPTIONS":
    case "HEAD":
      // Hono's on() for the methods without a convenience method.
      app.on(method, path, handler);
      break;
    default:
      assertUnreachable(method, "http method");
  }
}

// Shared systemQuery builder for r.httpRoute and extraRoutes (anonymous +
// signature entries). requestContext.run must wrap the dispatcher call —
// both route kinds run outside the requestIdMiddleware chain that normally
// populates it, and `rateLimit: {per: "ip", ...}` on a handler invoked
// through systemQuery is otherwise silent dead-code (enforceRateLimit reads
// requestContext.get()?.ip, undefined without this wrap).
export function makeSystemQuery(
  // biome-ignore lint/suspicious/noExplicitAny: Hono context generics are invisible at the framework boundary
  c: import("hono").Context<any, any>,
  dispatcher: Dispatcher,
  clientIpResolver?: ClientIpResolver,
): ContractQuery<[tenantId: TenantId]> {
  return bindContractQuery<[tenantId: TenantId]>((type, payload, tenantId) =>
    requestContext.run(requestContext.get() ?? buildRequestContextData(c, clientIpResolver), () =>
      dispatcher.query(type, payload, createAnonymousUser(tenantId)),
    ),
  );
}

type DispatchContext = Pick<AppContext, "meter" | "log" | "_escapeHatchAuditSink">;

type DispatchTarget = Pick<
  HttpRouteDefinition,
  "method" | "path" | "anonymous" | "systemDispatch"
> & { readonly declaredBy?: "r.signatureRoute" };

function callerUser(
  c: Context,
  caller: HttpRouteCaller,
  route: DispatchTarget,
  qualifiedName: string,
  context: DispatchContext,
): SessionUser {
  if (caller.as === "system") {
    const declared = `[kumiko] ${route.declaredBy ?? "r.httpRoute"} ${route.method} ${route.path}`;
    const optIn = route.systemDispatch;
    if (optIn === undefined) {
      throw new Error(
        `${declared}: dispatch as "system" needs a systemDispatch declaration on the route`,
      );
    }
    if (!optIn.allow.includes(qualifiedName)) {
      throw new Error(`${declared}: systemDispatch does not allow "${qualifiedName}"`);
    }
    reportSystemDispatch(route, caller.tenantId, optIn.reason, context);
    return createSystemUser(caller.tenantId);
  }
  const user = route.anonymous ? undefined : getUser(c);
  if (user === undefined) {
    throw new Error(
      '[kumiko] r.httpRoute: dispatch as "session" needs a route with anonymous: false',
    );
  }
  return user;
}

// Same trail as an identity switch: every system call of a route shows up in the escape-hatch audit.
function reportSystemDispatch(
  route: DispatchTarget,
  tenantId: TenantId,
  reason: string,
  context: DispatchContext,
): void {
  createEscapeHatchReporter({
    handler: `${route.method} ${route.path}`,
    tenantId,
    actor: SYSTEM_USER_ID,
    sink: context._escapeHatchAuditSink,
    log: context.log ?? createFallbackLogger("http-route"),
    ...(context.meter && { meter: context.meter }),
  })("identity-switch", reason, { id: SYSTEM_USER_ID, tenantId });
}

// Same request-context wrap as makeSystemQuery, so per-IP rate limits on the dispatched handler count.
export function makeHttpRouteDispatch(args: {
  readonly c: Context;
  readonly dispatcher: Dispatcher;
  readonly clientIpResolver: ClientIpResolver | undefined;
  readonly route: DispatchTarget;
  readonly context: DispatchContext;
}): HttpRouteDispatch {
  const { c, dispatcher, clientIpResolver, route, context } = args;
  const inRequestContext = <T>(run: () => Promise<T>): Promise<T> =>
    requestContext.run(requestContext.get() ?? buildRequestContextData(c, clientIpResolver), run);
  return {
    write: bindContractWrite<[caller: HttpRouteCaller]>((type, payload, caller) =>
      inRequestContext(() =>
        dispatcher.write(type, payload, callerUser(c, caller, route, type, context)),
      ),
    ),
    query: bindContractQuery<[caller: HttpRouteCaller]>((type, payload, caller) =>
      inRequestContext(() =>
        dispatcher.query(type, payload, callerUser(c, caller, route, type, context)),
      ),
    ),
  };
}

// Header and cookie stay out: on a public page the visitor must not choose the tenant.
export function makeHostTenantId(
  c: Context,
  anonymousAccess: AnonymousAccessResolved | undefined,
): () => Promise<TenantId | null> {
  return async () => {
    if (anonymousAccess === undefined) return null;
    if (anonymousAccess.defaultTenantId !== undefined) return anonymousAccess.defaultTenantId;
    const resolved = (await anonymousAccess.tenantResolver?.(c)) ?? null;
    if (resolved === null) return null;
    if (
      anonymousAccess.tenantExists !== undefined &&
      !(await anonymousAccess.tenantExists(resolved))
    ) {
      return null;
    }
    return resolved;
  };
}
