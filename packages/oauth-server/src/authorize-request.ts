import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import * as z from "zod";
import type { ClientMetadata } from "./cimd.ts";
import { OFFLINE_ACCESS_SCOPE } from "./constants.ts";
import type { ResolvedOauthOptions } from "./options.ts";
import { isWellFormedCodeChallenge } from "./pkce.ts";
import { isRegisteredRedirectUri } from "./redirect-uri.ts";

export const authorizeParamsSchema = z.object({
  responseType: z.string().max(64),
  clientId: z.string().max(2048),
  redirectUri: z.string().max(2048),
  codeChallenge: z.string().max(256).optional(),
  codeChallengeMethod: z.string().max(32).optional(),
  scope: z.string().max(2048).optional(),
  state: z.string().max(2048).optional(),
  resource: z.string().max(2048).optional(),
});
export type AuthorizeParams = z.infer<typeof authorizeParamsSchema>;

export type AuthorizeRedirectError = {
  readonly kind: "redirect-error";
  readonly redirectUri: string;
  readonly error:
    | "invalid_request"
    | "invalid_scope"
    | "invalid_target"
    | "unsupported_response_type";
  readonly description: string;
  readonly state: string | undefined;
};

export type ValidAuthorizeRequest = {
  readonly kind: "valid";
  readonly client: ClientMetadata;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly scopes: readonly string[];
  readonly state: string | undefined;
};

// A problem with client_id or redirect_uri must never redirect (RFC 6749 section 4.1.2.1).
export type AuthorizeRejected = { readonly kind: "reject-page"; readonly reason: string };

export type AuthorizeOutcome = ValidAuthorizeRequest | AuthorizeRedirectError | AuthorizeRejected;

const log = createFallbackLogger("oauth-server");

// The client may probe internal addresses through its client_id; only the server log learns why a
// metadata document was refused.
const NOT_HTTPS_REASON = "not_https";
const METADATA_UNAVAILABLE_REASON = "client_metadata_unavailable";

function requestedScopes(scope: string | undefined, options: ResolvedOauthOptions) {
  const asked = (scope ?? "").split(" ").filter((entry) => entry !== "");
  if (asked.length === 0) return options.defaultScopes;
  const supported = options.scopesSupported;
  return asked.every((entry) => supported.includes(entry)) ? [...new Set(asked)] : null;
}

function normalizedResource(value: string): string | null {
  return URL.canParse(value) ? new URL(value).href.replace(/\/$/, "") : null;
}

// RFC 8707: a token asked for another server would let that server replay it here. Clients that send
// no resource stay accepted.
export function isForeignResource(resource: string | undefined, ownResource: string): boolean {
  if (resource === undefined) return false;
  // Whitespace means several values (a repeated parameter arrives joined by a space). It has to be
  // refused before URL parsing: dot segments in a later value would erase everything in between.
  if (/\s/.test(resource)) return true;
  return normalizedResource(resource) !== normalizedResource(ownResource);
}

export const FOREIGN_RESOURCE_DESCRIPTION = "the requested resource is not served here";

export function accessTokenScopes(scopes: readonly string[]): readonly string[] {
  return scopes.filter((scope) => scope !== OFFLINE_ACCESS_SCOPE);
}

export async function validateAuthorizeRequest(
  params: AuthorizeParams,
  options: ResolvedOauthOptions,
): Promise<AuthorizeOutcome> {
  if (!params.clientId.startsWith("https://")) {
    return { kind: "reject-page", reason: "client_id_not_https" };
  }
  const client = await options.clientResolver(params.clientId);
  if (!client.ok) {
    if (client.reason === NOT_HTTPS_REASON)
      return { kind: "reject-page", reason: NOT_HTTPS_REASON };
    log.warn("client metadata refused", { clientId: params.clientId, reason: client.reason });
    return { kind: "reject-page", reason: METADATA_UNAVAILABLE_REASON };
  }
  if (
    !isRegisteredRedirectUri(params.redirectUri, options.allowedRedirectUris) ||
    !isRegisteredRedirectUri(params.redirectUri, client.redirectUris)
  ) {
    return { kind: "reject-page", reason: "redirect_uri_not_allowed" };
  }
  const redirectError = (
    error: AuthorizeRedirectError["error"],
    description: string,
  ): AuthorizeRedirectError => ({
    kind: "redirect-error",
    redirectUri: params.redirectUri,
    error,
    description,
    state: params.state,
  });
  if (isForeignResource(params.resource, options.resource)) {
    return redirectError("invalid_target", FOREIGN_RESOURCE_DESCRIPTION);
  }
  if (params.responseType !== "code") {
    return redirectError("unsupported_response_type", "only response_type=code is supported");
  }
  if (params.codeChallengeMethod !== "S256") {
    return redirectError("invalid_request", "code_challenge_method must be S256");
  }
  if (params.codeChallenge === undefined || !isWellFormedCodeChallenge(params.codeChallenge)) {
    return redirectError("invalid_request", "code_challenge is missing or malformed");
  }
  const scopes = requestedScopes(params.scope, options);
  if (scopes === null) return redirectError("invalid_scope", "the requested scope is not offered");
  if (accessTokenScopes(scopes).length === 0) {
    return redirectError("invalid_scope", "at least one scope besides offline_access is required");
  }
  return {
    kind: "valid",
    client,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    scopes,
    state: params.state,
  };
}

// Every redirect to the client carries the issuer (RFC 9207), so a client that talks to several
// servers can tell a mix-up attack from an honest answer.
export function redirectWithParams(
  redirectUri: string,
  issuer: string,
  params: Readonly<Record<string, string | undefined>>,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("iss", issuer);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}
