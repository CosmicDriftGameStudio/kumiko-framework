// Pure constants — client-marked so the web screen (web/) may import screen-id
// and QN names without pulling the feature's server runtime barrel.
export const PAT_FEATURE = "personal-access-tokens";
export const API_TOKEN_ENTITY_NAME = "api-token" as const;
// Store table the admin token list reads; the writers signal it by this name.
export const API_TOKEN_SOURCE = "store_api_tokens" as const;

// Snake_case reason strings (Error-Reasons guard: no colons/dashes).
export const PatErrors = {
  ownershipDenied: "ownership_denied",
  // An mcp token may not outlive the system-wide mcpTokenMaxDays.
  mcpLifetimeTooLong: "mcp_lifetime_too_long",
  // The app mounts the feature with `kinds` that leave this kind out.
  kindNotAllowed: "kind_not_allowed",
  // The row budget is per token: without a cap a member would multiply it with more tokens.
  mcpTokenLimitReached: "mcp_token_limit_reached",
  // mcp-server is mounted but it or audit is switched off for this tenant (toggle or tier): the token would only get 403.
  mcpNotEnabled: "mcp_not_enabled",
  // Server-side minting: the named user holds no membership in the tenant.
  notAMember: "not_a_member",
  // Server-side minting: a scope that is not "<domain>:read|write" of the app's catalog.
  unknownScope: "unknown_scope",
  // Re-keying needs a token that is not revoked (an expired one is fine); a revoked or unknown one is not.
  tokenNotActive: "token_not_active",
} as const;

export const PAT_KINDS = ["api", "mcp"] as const;
export type PatKind = (typeof PAT_KINDS)[number];
// An MCP token works only on the route of `mcp-server`, so an app opts in together with that feature.
export const PAT_DEFAULT_KINDS: readonly PatKind[] = ["api"];

export const MCP_TOKEN_MAX_DAYS_KEY = "personal-access-tokens:config:mcp-token-max-days" as const;
export const MCP_TOKEN_MAX_DAYS_CEILING = 90;
export const DEFAULT_MCP_TOKEN_MAX_DAYS = MCP_TOKEN_MAX_DAYS_CEILING;
export const MCP_TOKENS_PER_USER_KEY = "personal-access-tokens:config:mcp-tokens-per-user" as const;
export const DEFAULT_MCP_TOKENS_PER_USER = 5;
export const MCP_TOKENS_PER_USER_CEILING = 50;
// A token is marked used at most this often, so the hot auth path does not write per request.
export const PAT_LAST_USED_RESOLUTION_MS = 5 * 60 * 1000;

// Where an MCP client connects; the framework mounts the route here.
export const MCP_PATH = "/api/mcp";

// expiresInDays default when omitted at mint time. A silent "never expires"
// default is a standing-credential risk; the existing 3650-day cap still
// lets callers who genuinely want a long-lived token pass it explicitly.
export const PAT_DEFAULT_EXPIRES_IN_DAYS = 90;

export const PAT_MAX_EXPIRES_IN_DAYS = 3650;

// Declarative projectionList screen id — the caller's own tokens, revoke as a
// row action. The app places it via r.nav.
export const PAT_SCREEN_ID = "api-tokens";

// Declarative secretMint screen id — mints a new token, reveals it once.
export const PAT_MINT_SCREEN_ID = "api-token-create";

// Tenant admin: every token of the tenant, revoke all.
export const PAT_ADMIN_SCREEN_ID = "api-tokens-admin";

export const PatHandlers = {
  create: "personal-access-tokens:write:create",
  revoke: "personal-access-tokens:write:revoke",
  adminRevokeAll: "personal-access-tokens:write:admin-revoke-all",
  adminRevoke: "personal-access-tokens:write:admin-revoke",
} as const;

// Server-side API for another feature's code (an authorization server): reachable only in-process
// as the tenant's system user, never over /api/write or /api/query.
export const PatSystemHandlers = {
  issue: "personal-access-tokens:write:system-issue",
  rekey: "personal-access-tokens:write:system-rekey",
  revoke: "personal-access-tokens:write:system-revoke",
  deleteEnded: "personal-access-tokens:write:system-delete-ended",
} as const;

export const PatSystemQueries = {
  unrevokedIds: "personal-access-tokens:query:system-unrevoked-ids",
  canIssue: "personal-access-tokens:query:system-can-issue",
  findByRawToken: "personal-access-tokens:query:system-find-by-raw-token",
} as const;

export const PatQueries = {
  mine: "personal-access-tokens:query:mine",
  createForm: "personal-access-tokens:query:create-form",
  adminList: "personal-access-tokens:query:admin-list",
  availableScopes: "personal-access-tokens:query:available-scopes",
  availability: "personal-access-tokens:query:availability",
} as const;

// Only the first chars of a minted token are stored (alongside the hash) so the
// UI can show "kpat_ab12…" for recognition without ever holding the secret.
export const PAT_PREFIX_DISPLAY_LENGTH = 12;
export const MCP_TOKEN_PREFIX = "kmcp_";
// Longer input is rejected by PatSystemApi.findByRawToken; no token of this feature is that long.
export const PAT_FIND_BY_RAW_TOKEN_MAX_LENGTH = 256;

export type PatRateLimit = { readonly maxRequests: number; readonly windowMs: number };

// Default per-token request rate for PAT-authenticated calls. Generous enough
// for normal automation, low enough to blunt a leaked-token abuse spike.
export const PAT_DEFAULT_RATE_LIMIT: PatRateLimit = { maxRequests: 120, windowMs: 60_000 };
