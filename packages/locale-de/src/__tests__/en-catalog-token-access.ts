// English copy of the token access screen and the token admin screen.

export const tokenAccessEnCatalog: Readonly<Record<string, string>> = {
  "audit:nav.tokenAccess": "Token access",
  "screen:token-access.title": "Which token read what",
  "audit.token.description":
    "Every call an access token made, with the tool it used, how many rows it read and whether it was refused. Argument values are never stored.",
  "audit.token.col.token": "Token",
  "audit.token.col.owner": "Owner",
  "audit.token.col.tool": "Tool",
  "audit.token.col.rows": "Rows read",
  "audit.token.col.outcome": "Result",
  "audit.token.col.reason": "Refused because",
  "audit.token.outcome.ok": "Done",
  "audit.token.outcome.error": "Failed",
  "audit.token.outcome.rejected": "Refused",
  "audit.token.reason.scope": "Not allowed for this token",
  "audit.token.reason.rate_limit": "Too many calls per minute",
  "audit.token.reason.feature_disabled": "Feature switched off",
  "audit.token.reason.budget": "Daily row limit reached",
  "audit.token.reason.origin": "Wrong origin",
  "audit.token.empty.title": "No token calls yet",
  "audit.token.empty.hint":
    "Calls made with an access token over MCP show up here as soon as they happen.",
  "audit.token.search": "Search token name or prefix",
  "screen:api-tokens-admin.title": "All access tokens",
  "personal-access-tokens:nav.admin": "Access tokens",
  "pat.admin.description":
    "Every access token of this organization, with its owner and when it was last used. Revoke all if a token may have leaked.",
  "pat.admin.col.owner": "Owner",
  "pat.admin.col.kind": "Used for",
  "pat.admin.col.lastUsed": "Last used",
  "pat.list.kind.api": "HTTP API",
  "pat.list.kind.mcp": "MCP",
  "pat.admin.revokeAll": "Revoke all tokens",
  "pat.admin.revokeAll.confirm":
    "Revoke every access token of this organization? All integrations and agents using one stop working immediately; users create new tokens afterwards.",
  "pat.admin.empty.title": "No access tokens yet",
  "pat.admin.empty.hint": "Tokens that members create will show up here.",
  "pat.errors.mcpLifetimeTooLong":
    "An MCP token may be valid for {maxDays} days at most. Choose a shorter lifetime.",
  "personal-access-tokens:entity:__action-form__:field:kind": "Used for",
  "personal-access-tokens:entity:__action-form__:field:kind:option:api":
    "HTTP API (scripts and integrations)",
  "personal-access-tokens:entity:__action-form__:field:kind:option:mcp":
    "MCP (AI agents, shorter lifetime, daily row limit)",
};
