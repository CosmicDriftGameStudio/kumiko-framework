// @runtime client
// Plain strings, no imports: the consent screen and client plugin share them with the server.
export const OAUTH_FEATURE = "oauth";

export const OAUTH_PATHS = {
  metadata: "/.well-known/oauth-authorization-server",
  authorize: "/oauth/authorize",
  token: "/oauth/token",
  revoke: "/oauth/revoke",
} as const;

export const OauthHandlers = {
  consentGrant: "oauth:write:consent-grant",
  consentDeny: "oauth:write:consent-deny",
  token: "oauth:write:token",
  revoke: "oauth:write:revoke",
  disconnect: "oauth:write:disconnect",
  disconnectMine: "oauth:write:disconnect-mine",
  recordConnectionGrant: "oauth:write:record-connection-grant",
  endConnection: "oauth:write:end-connection",
} as const;

export const CONNECTION_AGGREGATE_TYPE = "oauth-connection";
export const CONNECTION_GRANTED_EVENT_SHORT = "connection-granted";
export const CONNECTION_ENDED_EVENT_SHORT = "connection-ended";
export const CONNECTION_GRANTED_EVENT_QN = "oauth:event:connection-granted";
export const CONNECTION_ENDED_EVENT_QN = "oauth:event:connection-ended";

// A refresh whose response got lost, or a second parallel one, may be repeated for this long.
export const REFRESH_REUSE_GRACE_SECONDS = 60;
export const DEFAULT_GRANT_RATE_LIMIT_PER_MINUTE = 600;

export const OauthQueries = {
  consentContext: "oauth:query:consent-context",
  myConnections: "oauth:query:my-connections",
} as const;

export const OFFLINE_ACCESS_SCOPE = "offline_access";
// The renderer routes /<screenId>, so the default path is the short id of the consent screen.
export const CONSENT_SCREEN_ID = "consent";
export const DEFAULT_CONSENT_PATH = `/${CONSENT_SCREEN_ID}`;

export const AUTHORIZATION_CODE_TTL_SECONDS = 60;
export const MAX_CODE_TTL_SECONDS = 600;
// A used code stays as a tombstone so a replay is detected; the job drops it after this long.
export const CODE_TOMBSTONE_RETENTION_HOURS = 24;
// A revoked refresh record stays this long, then the job drops it.
export const REVOKED_REFRESH_RETENTION_HOURS = 24;
export const ACCESS_TOKEN_TTL_SECONDS = 24 * 60 * 60;
export const DEFAULT_REFRESH_IDLE_DAYS = 30;
export const DEFAULT_CONNECTION_MAX_DAYS = 365;
export const HOURS_PER_DAY = 24;
export const MILLIS_PER_HOUR = 3_600_000;
export const MAX_CLIENT_LABEL_LENGTH = 120;

export const OAUTH_CODE_ENTITY = "oauth-code";
export const OAUTH_REFRESH_TOKEN_ENTITY = "oauth-refresh-token";

// The server sends it with the refusal, the consent page shows it.
export const CONSENT_ACCOUNT_CHANGED_I18N_KEY = "oauth-server.consent.accountChanged";

// Why a tenant member can get no connection right now; the server sends the key, the page shows it.
export const CONSENT_REFUSAL_I18N_KEYS = {
  mcp_off: "oauth-server.consent.refused.mcpOff",
  connection_limit: "oauth-server.consent.refused.connectionLimit",
  not_a_member: "oauth-server.consent.refused.notAMember",
} as const;
export type ConnectionRefusal = keyof typeof CONSENT_REFUSAL_I18N_KEYS;

// Snake_case reasons (error-reasons guard: no colons or dashes).
export const OauthErrors = {
  authorizeRequestInvalid: "authorize_request_invalid",
  consentAccountChanged: "consent_account_changed",
  connectionRefused: "connection_refused",
} as const;

export const OAUTH_ERROR_CODES = [
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unsupported_grant_type",
  "invalid_scope",
  "invalid_target",
] as const;
export type OauthErrorCode = (typeof OAUTH_ERROR_CODES)[number];
