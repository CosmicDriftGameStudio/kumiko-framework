import type { ClientMetadata, ClientMetadataFailure } from "./cimd.ts";
import { resolveClientMetadata } from "./cimd.ts";
import {
  AUTHORIZATION_CODE_TTL_SECONDS,
  DEFAULT_CONNECTION_MAX_DAYS,
  DEFAULT_CONSENT_PATH,
  DEFAULT_GRANT_RATE_LIMIT_PER_MINUTE,
  DEFAULT_REFRESH_IDLE_DAYS,
  MAX_CLIENT_LABEL_LENGTH,
  MAX_CODE_TTL_SECONDS,
  OFFLINE_ACCESS_SCOPE,
} from "./constants.ts";
import { CLAUDE_REDIRECT_URIS, isLoopbackHost } from "./redirect-uri.ts";
import type { McpTokenPort } from "./token-port.ts";

export type ClientResolver = (
  clientIdUrl: string,
) => Promise<({ ok: true } & ClientMetadata) | ClientMetadataFailure>;

export type OauthServerOptions = {
  /** Public origin of the app, no trailing slash. Appears as `issuer` and prefixes every endpoint. */
  readonly issuer: string;
  /** The one resource (RFC 8707) tokens are issued for: the app's MCP address. Default
   *  `<issuer>/api/mcp`, the value the framework publishes in its resource metadata. */
  readonly resource?: string;
  /** Personal-access-token scope names a client may ask for. `offline_access` is always offered. */
  readonly scopes: readonly string[];
  /** Page of the app that shows the consent screen; the authorize route redirects there. */
  readonly consentPath?: string;
  readonly mcpTokens: McpTokenPort;
  /** A connection whose refresh token goes unused this many days ends with `invalid_grant`. Default 30. */
  readonly refreshIdleDays?: number;
  /** Hard lifetime of a connection from the first sign-in, however often it is refreshed. Default 365. */
  readonly connectionMaxDays?: number;
  /** Name shown to the member in "My tokens", per known client id. Never taken from the client's
   *  own metadata document; a client without an entry is labelled with the host of its client id. */
  readonly clientLabels?: Readonly<Record<string, string>>;
  /** Scopes granted when the request names none. Must be a subset of `scopes`; default: all of
   *  `scopes`. `offline_access` is never a default, a client has to ask for it. */
  readonly defaultScopes?: readonly string[];
  /** Replaces the client metadata fetch, for tests that cannot reach an https client. */
  readonly clientResolver?: ClientResolver;
  /** Redirect URIs a client may use at all, on top of its own document. Default: the Claude web
   *  callback and the loopback callbacks of Claude Code (port ignored when comparing). */
  readonly allowedRedirectUris?: readonly string[];
  /** Lifetime of an authorization code, 1 to 600 seconds; the default 60 is what clients expect. */
  readonly codeTtlSeconds?: number;
  /** Requests per minute and IP on the token and on the revocation endpoint. Default 600: hosted
   *  clients refresh for all their users from a few shared addresses. */
  readonly grantRateLimitPerMinute?: number;
};

export type ResolvedOauthOptions = {
  readonly issuer: string;
  readonly resource: string;
  readonly scopesSupported: readonly string[];
  readonly defaultScopes: readonly string[];
  readonly consentPath: string;
  readonly mcpTokens: McpTokenPort;
  readonly refreshIdleDays: number;
  readonly connectionMaxDays: number;
  readonly clientLabelFor: (clientId: string) => string;
  readonly clientResolver: ClientResolver;
  readonly codeTtlSeconds: number;
  readonly grantRateLimitPerMinute: number;
  readonly allowedRedirectUris: readonly string[];
};

export function clientHostOf(clientId: string): string {
  return URL.canParse(clientId) ? new URL(clientId).host : clientId;
}

function positiveDays(value: number | undefined, fallback: number, name: string): number {
  const days = value ?? fallback;
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`oauth-server: ${name} must be a whole number of days, at least 1`);
  }
  return days;
}

// The metadata route has a fixed path, so an issuer with a path or query could never be discovered.
function checkIssuer(issuer: string): void {
  const url = URL.canParse(issuer) ? new URL(issuer) : null;
  if (url === null || url.origin !== issuer) {
    throw new Error(
      "oauth-server: issuer must be a bare origin, without path, query, fragment or trailing slash",
    );
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopbackHost(url.hostname))) {
    throw new Error("oauth-server: issuer must be an https origin");
  }
}

function checkedResource(resource: string | undefined, issuer: string): string {
  const value = resource ?? `${issuer}/api/mcp`;
  if (!URL.canParse(value)) {
    throw new Error("oauth-server: resource must be an absolute URL");
  }
  return value;
}

function checkClientLabels(labels: Record<string, string> | undefined): void {
  for (const label of Object.values(labels ?? {})) {
    if (label.trim() === "" || label.length > MAX_CLIENT_LABEL_LENGTH) {
      throw new Error(
        `oauth-server: a client label must have 1 to ${MAX_CLIENT_LABEL_LENGTH} characters`,
      );
    }
  }
}

function checkedCodeTtl(value: number | undefined): number {
  const seconds = value ?? AUTHORIZATION_CODE_TTL_SECONDS;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_CODE_TTL_SECONDS) {
    throw new Error(
      `oauth-server: codeTtlSeconds must be a whole number between 1 and ${MAX_CODE_TTL_SECONDS}`,
    );
  }
  return seconds;
}

function checkedGrantRateLimit(value: number | undefined): number {
  const limit = value ?? DEFAULT_GRANT_RATE_LIMIT_PER_MINUTE;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("oauth-server: grantRateLimitPerMinute must be a whole number, at least 1");
  }
  return limit;
}

export function resolveOauthOptions(options: OauthServerOptions): ResolvedOauthOptions {
  checkIssuer(options.issuer);
  checkClientLabels(options.clientLabels);
  const defaultScopes = options.defaultScopes ?? options.scopes;
  if (defaultScopes.some((scope) => !options.scopes.includes(scope))) {
    throw new Error("oauth-server: every default scope must be one of the offered scopes");
  }
  const codeTtlSeconds = checkedCodeTtl(options.codeTtlSeconds);
  const scopesSupported = [...new Set([...options.scopes, OFFLINE_ACCESS_SCOPE])];
  return {
    issuer: options.issuer,
    resource: checkedResource(options.resource, options.issuer),
    scopesSupported,
    defaultScopes: [...defaultScopes],
    consentPath: options.consentPath ?? DEFAULT_CONSENT_PATH,
    mcpTokens: options.mcpTokens,
    refreshIdleDays: positiveDays(
      options.refreshIdleDays,
      DEFAULT_REFRESH_IDLE_DAYS,
      "refreshIdleDays",
    ),
    connectionMaxDays: positiveDays(
      options.connectionMaxDays,
      DEFAULT_CONNECTION_MAX_DAYS,
      "connectionMaxDays",
    ),
    clientLabelFor: (clientId) =>
      options.clientLabels?.[clientId] ?? clientHostOf(clientId).slice(0, MAX_CLIENT_LABEL_LENGTH),
    allowedRedirectUris: options.allowedRedirectUris ?? CLAUDE_REDIRECT_URIS,
    codeTtlSeconds,
    grantRateLimitPerMinute: checkedGrantRateLimit(options.grantRateLimitPerMinute),
    clientResolver: options.clientResolver ?? ((clientIdUrl) => resolveClientMetadata(clientIdUrl)),
  };
}
