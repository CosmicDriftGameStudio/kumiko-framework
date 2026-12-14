// English copy of the token access screen and the token admin screen.

export const tokenAccessEnCatalog: Readonly<Record<string, string>> = {
  "audit:nav.tokenAccess": "Token access",
  "screen:token-access.title": "Which token read what",
  "audit.token.description":
    "Every call an access token made, with the tool it used, how many rows it read and whether it was refused. Argument values are never stored. Where a call came from (IP address) is not stored. Count: this refusal and the ones since the previous row.",
  "audit.token.col.token": "Token",
  "audit.token.col.owner": "Owner",
  "audit.token.col.tool": "Tool",
  "audit.token.col.rows": "Rows read",
  "audit.token.col.outcome": "Result",
  "audit.token.col.refusals": "Count",
  "audit.token.col.reason": "Refused because",
  "audit.token.outcome.ok": "Done",
  "audit.token.outcome.error": "Failed",
  "audit.token.outcome.rejected": "Refused",
  "audit.token.reason.scope": "Not allowed for this token",
  "audit.token.reason.rate_limit": "Too many calls per minute",
  "audit.token.reason.feature_disabled": "Feature switched off",
  "audit.token.reason.budget": "Daily row limit reached",
  "audit.token.reason.origin": "Call from a website that is not approved",
  "audit.token.reason.revoked": "Token was revoked",
  "audit.token.reason.expired": "Token has expired",
  "audit.token.rows.none": "nothing read",
  "audit.token.alert.title": "{name}: {count} calls refused",
  "audit.token.alert.unknown": "Unknown token {prefix}",
  "audit.token.alert.owner.unknown": "an unknown owner",
  "audit.token.alert.body": "Read this hour: {rows} rows\nToken {prefix} of {owner}",
  "audit.token.alert.body.none": "No data was read.\nToken {prefix} of {owner}",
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
  "pat.admin.col.created": "Created",
  "pat.admin.col.revoked": "Revoked",
  "pat.admin.revoked.by": "by {name}",
  "pat.list.kind.api": "HTTP API",
  "pat.list.kind.mcp": "MCP",
  "pat.admin.revokeAll": "Revoke all tokens",
  "pat.admin.revokeAll.confirm":
    "Revoke all active tokens of this business? They stop working immediately and every automation using one stops. This is final.",
  "pat.admin.log": "Log",
  "pat.admin.revoke.confirm":
    'Revoke the token "{name}" ({prefix}) of {owner}? This is final: the token stops working immediately and cannot be reactivated. Everything that uses this token (e.g. automations of {owner}) stops working. {owner} creates a new token in their own account under "API-Tokens".',
  "pat.admin.revoke.done": '"{name}" revoked. If it is still needed, create a new token.',
  "pat.admin.revoke": "Revoke token",
  "audit.token.manage": "Manage token",
  "pat.admin.empty.title": "No access tokens yet",
  "pat.admin.empty.hint": "Tokens that members create will show up here.",
  "pat.admin.search": "Search token name or prefix",
  "pat.errors.mcpTokenLimitReached":
    "You already have {maxTokens} active MCP tokens. Revoke one before creating another.",
  "pat.errors.kindNotAllowed": "This app does not offer tokens of this kind.",
  "pat.errors.mcpLifetimeTooLong":
    "An MCP token may be valid for {maxDays} days at most. Choose a shorter lifetime.",
  "personal-access-tokens:entity:__action-form__:field:kind": "Used for",
  "personal-access-tokens:entity:__action-form__:field:kind:option:api":
    "HTTP API (scripts and integrations)",
  "personal-access-tokens:entity:__action-form__:field:kind:option:mcp":
    "MCP (AI agents, shorter lifetime, daily row limit)",
};
