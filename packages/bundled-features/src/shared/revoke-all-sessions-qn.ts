// Literal QNs: the sessions and personal-access-tokens features are optional, so callers look the
// handlers up in the registry instead of importing them.
export const REVOKE_ALL_SESSIONS_QN = "sessions:write:user-session:revoke-all-for-user";
export const REVOKE_PAT_TOKENS_OF_USER_QN = "personal-access-tokens:write:revoke-for-user";
