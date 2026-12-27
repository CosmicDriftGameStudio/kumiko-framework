// A route a feature receives signed calls of a foreign server on (webhooks, verification
// callbacks). Unlike r.httpRoute it may sit under /api: verify() replaces the auth chain.

import type { Context } from "hono";
import type { Registry } from "./feature.ts";
import type { ContractQuery, ContractWrite } from "./handler-contract.ts";
import type {
  HttpRouteCaller,
  HttpRouteMethod,
  HttpRouteRateLimit,
  HttpRouteSystemDispatch,
} from "./http-route.ts";
import type { SecretsContext } from "./secrets-types.ts";

export type SignatureRouteRequest = {
  readonly rawBody: string;
  /** Lowercase header names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /** Full request URL with the query string byte for byte as sent; some providers sign it raw. */
  readonly rawUrl: string;
};

export type SignatureRouteVerifyDeps = {
  readonly registry: Registry;
  readonly secrets?: SecretsContext;
};

type SystemCaller = Extract<HttpRouteCaller, { readonly as: "system" }>;

/** Only the handlers in `systemDispatch.allow`, run as the tenant's system user. */
export type SignatureRouteDispatch = {
  readonly write: ContractWrite<[caller: SystemCaller]>;
  readonly query: ContractQuery<[caller: SystemCaller]>;
};

export type SignatureRouteDeps = SignatureRouteVerifyDeps & {
  readonly dispatch: SignatureRouteDispatch;
  /** Resolved with the server's trustedProxyHops; never read X-Forwarded-For yourself. */
  readonly clientIp: string;
};

export type SignatureRouteDefinition<TVerified> = {
  readonly method: HttpRouteMethod;
  /** Under "/api/" only a fixed path: no ":param", no "*". */
  readonly path: string;
  /** Checked before verify(); fail-open and skipped without Redis, like r.httpRoute's. */
  readonly rateLimit?: HttpRouteRateLimit;
  readonly systemDispatch: HttpRouteSystemDispatch;
  /** Proves the sender before anything is written. Reject with ExtraRouteRejection; any other
   *  throw answers 401. */
  readonly verify: (
    request: SignatureRouteRequest,
    deps: SignatureRouteVerifyDeps,
  ) => Promise<TVerified>;
  readonly handler: (
    c: Context,
    verified: TVerified,
    deps: SignatureRouteDeps,
  ) => Response | Promise<Response>;
};

type Respond = (c: Context, deps: SignatureRouteDeps) => Response | Promise<Response>;

/** A stored route: `accept` keeps what verify() proved paired with its handler without a cast. */
export type RegisteredSignatureRoute = Pick<
  SignatureRouteDefinition<unknown>,
  "method" | "path" | "rateLimit" | "systemDispatch"
> & {
  readonly accept: (
    request: SignatureRouteRequest,
    deps: SignatureRouteVerifyDeps,
  ) => Promise<Respond>;
};
