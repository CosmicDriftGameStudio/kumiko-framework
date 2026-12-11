// Pure constants — client-marked so the web screen (web/) may import screen-id
// and QN names without pulling the feature's server runtime barrel.
export const PAT_FEATURE = "personal-access-tokens";
export const API_TOKEN_ENTITY_NAME = "api-token" as const;

// Snake_case reason strings (Error-Reasons guard: no colons/dashes).
export const PatErrors = {
  ownershipDenied: "ownership_denied",
  // Uniform for wrong-password AND missing/wrong MFA code — a distinct
  // reason per case would leak whether the account has MFA enrolled.
  reauthRequired: "reauth_required",
  // Only after the password was right, so it tells nobody without the password anything. The
  // account confirms by a mailed code and minting a token has no mail-code path.
  reauthCodeUnsupported: "reauth_code_unsupported",
} as const;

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

export const PatHandlers = {
  create: "personal-access-tokens:write:create",
  revoke: "personal-access-tokens:write:revoke",
  revokeForUser: "personal-access-tokens:write:revoke-for-user",
} as const;

export const PatQueries = {
  mine: "personal-access-tokens:query:mine",
  availableScopes: "personal-access-tokens:query:available-scopes",
  availability: "personal-access-tokens:query:availability",
} as const;

// Only the first chars of a minted token are stored (alongside the hash) so the
// UI can show "kpat_ab12…" for recognition without ever holding the secret.
export const PAT_PREFIX_DISPLAY_LENGTH = 12;

export type PatRateLimit = { readonly maxRequests: number; readonly windowMs: number };

// Default per-token request rate for PAT-authenticated calls. Generous enough
// for normal automation, low enough to blunt a leaked-token abuse spike.
export const PAT_DEFAULT_RATE_LIMIT: PatRateLimit = { maxRequests: 120, windowMs: 60_000 };
