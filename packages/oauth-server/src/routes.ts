import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { readResponseCapped } from "@cosmicdrift/kumiko-framework/http";
import type { HttpRouteHandlerDeps } from "@cosmicdrift/kumiko-types/http-route";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import type { Context } from "hono";
import {
  authorizeParamsSchema,
  redirectWithParams,
  validateAuthorizeRequest,
} from "./authorize-request.ts";
import { OAUTH_PATHS, OauthHandlers } from "./constants.ts";
import { MAX_REVOCABLE_TOKEN_LENGTH } from "./handlers/token.write.ts";
import type { ResolvedOauthOptions } from "./options.ts";
import { queryKeepingEveryResource } from "./web/consent-request.ts";

const MAX_FORM_BYTES = 8 * 1024;
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

// `resource` is missing on purpose: a repeated one is answered with invalid_target (RFC 8707).
const AUTHORIZE_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "state",
] as const;
const TOKEN_PARAMS = [
  "grant_type",
  "code",
  "code_verifier",
  "client_id",
  "redirect_uri",
  "refresh_token",
] as const;
const REVOKE_PARAMS = ["token", "token_type_hint", "client_id"] as const;

// OAuth 2.1 forbids repeating a parameter: two readers of one request could pick different values.
function hasRepeatedParam(params: URLSearchParams, known: readonly string[]): boolean {
  return known.some((name) => params.getAll(name).length > 1);
}

export function buildMetadata(options: ResolvedOauthOptions) {
  const { issuer } = options;
  return {
    issuer,
    authorization_endpoint: `${issuer}${OAUTH_PATHS.authorize}`,
    token_endpoint: `${issuer}${OAUTH_PATHS.token}`,
    revocation_endpoint: `${issuer}${OAUTH_PATHS.revoke}`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    scopes_supported: options.scopesSupported,
  };
}

export function metadataRoute(options: ResolvedOauthOptions) {
  return (c: Context): Response =>
    c.json(buildMetadata(options), 200, { "cache-control": "public, max-age=300" });
}

function errorPage(c: Context, reason: string): Response {
  // No user input is echoed: the request is not trusted enough to redirect or to reflect.
  return c.text(
    `This sign-in request cannot be completed (${reason}). Return to the application you came from and start again.`,
    400,
    NO_STORE,
  );
}

export function authorizeRoute(options: ResolvedOauthOptions) {
  return async (c: Context): Promise<Response> => {
    const params = new URL(c.req.url).searchParams;
    if (hasRepeatedParam(params, AUTHORIZE_PARAMS)) return errorPage(c, "invalid_request");
    const q = queryKeepingEveryResource(params);
    const parsed = authorizeParamsSchema.safeParse({
      responseType: q["response_type"] ?? "",
      clientId: q["client_id"] ?? "",
      redirectUri: q["redirect_uri"] ?? "",
      codeChallenge: q["code_challenge"],
      codeChallengeMethod: q["code_challenge_method"],
      scope: q["scope"],
      state: q["state"],
      resource: q["resource"],
    });
    if (!parsed.success) return errorPage(c, "invalid_request");
    const outcome = await validateAuthorizeRequest(parsed.data, options);
    if (outcome.kind === "reject-page") return errorPage(c, outcome.reason);
    if (outcome.kind === "redirect-error") {
      return c.redirect(
        redirectWithParams(outcome.redirectUri, options.issuer, {
          error: outcome.error,
          error_description: outcome.description,
          state: outcome.state,
        }),
        302,
      );
    }
    // The consent page sits behind the app's login guard, which sends anonymous visitors to sign in
    // and back; this anonymous route cannot read the session itself.
    const target = new URL(options.consentPath, options.issuer);
    for (const [key, value] of Object.entries(q)) target.searchParams.set(key, value);
    return c.redirect(target.toString(), 302);
  };
}

// The token and revoke handlers are dispatchOnly and tenantless in effect: the grant's tenant comes
// from the stored code or refresh record, so the call needs no tenant of its own.
const GRANT_CALLER = { as: "system", tenantId: SYSTEM_TENANT_ID } as const;

function jsonError(error: string, description: string, status: 400 | 401 | 429 | 500): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

// Only a refused request is the client's to fix; a failure inside the server must reach the client
// and the monitoring as a 5xx, not look like a permanent malformed request.
function dispatchFailureResponse(httpStatus: number, malformedDescription: string): Response {
  if (httpStatus >= 500)
    return jsonError("server_error", "the server could not complete the request", 500);
  if (httpStatus === 429) return jsonError("invalid_request", "too many requests", 429);
  return jsonError("invalid_request", malformedDescription, 400);
}

// Far below the framework's body limit: an OAuth form is a few hundred bytes and these routes are
// anonymous. The cap applies while reading, for bodies that declare no length.
async function readForm(c: Context): Promise<URLSearchParams | null> {
  const type = c.req.header("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded")) return null;
  if (Number(c.req.header("content-length") ?? 0) > MAX_FORM_BYTES) return null;
  const body = await readResponseCapped(new Response(c.req.raw.body), MAX_FORM_BYTES);
  return body.kind === "too-large"
    ? null
    : new URLSearchParams(new TextDecoder().decode(body.bytes));
}

export function tokenRoute() {
  return async (c: Context, deps: HttpRouteHandlerDeps): Promise<Response> => {
    const params = await readForm(c);
    if (params === null) return jsonError("invalid_request", "expected a form-encoded body", 400);
    if (hasRepeatedParam(params, TOKEN_PARAMS)) {
      return jsonError("invalid_request", "a parameter is repeated", 400);
    }
    const form = queryKeepingEveryResource(params);
    const result = await deps.dispatch.write(
      OauthHandlers.token,
      {
        grantType: form["grant_type"],
        code: form["code"],
        codeVerifier: form["code_verifier"],
        clientId: form["client_id"],
        redirectUri: form["redirect_uri"],
        refreshToken: form["refresh_token"],
        resource: form["resource"],
      },
      GRANT_CALLER,
    );
    if (!result.isSuccess) {
      return dispatchFailureResponse(result.error.httpStatus, "the token request is malformed");
    }
    const data = result.data;
    if (!isPlainObject(data)) return jsonError("server_error", "the token request failed", 500);
    if (data["ok"] === true && isPlainObject(data["response"])) {
      return Response.json(data["response"], { status: 200, headers: NO_STORE });
    }
    const error = typeof data["error"] === "string" ? data["error"] : "invalid_request";
    const description = typeof data["description"] === "string" ? data["description"] : "";
    return jsonError(error, description, error === "invalid_client" ? 401 : 400);
  };
}

export function revokeRoute() {
  return async (c: Context, deps: HttpRouteHandlerDeps): Promise<Response> => {
    const params = await readForm(c);
    if (params !== null && hasRepeatedParam(params, REVOKE_PARAMS)) {
      return jsonError("invalid_request", "a parameter is repeated", 400);
    }
    const token = params?.get("token");
    if (!token) return jsonError("invalid_request", "token is required", 400);
    // RFC 7009 section 2.2: an invalid token is no error. Nothing this long was ever issued here.
    if (token.length > MAX_REVOCABLE_TOKEN_LENGTH) {
      return new Response(null, { status: 200, headers: NO_STORE });
    }
    // An access token carries no tenant, so it is looked up in the tenant this host resolves to.
    // A refresh token is bound to its stored grant and revokes in any tenant.
    const tenantId = (await deps.hostTenantId()) ?? SYSTEM_TENANT_ID;
    const result = await deps.dispatch.write(
      OauthHandlers.revoke,
      { token },
      { as: "system", tenantId },
    );
    if (!result.isSuccess) {
      return dispatchFailureResponse(result.error.httpStatus, "the revocation is malformed");
    }
    return new Response(null, { status: 200, headers: NO_STORE });
  };
}
