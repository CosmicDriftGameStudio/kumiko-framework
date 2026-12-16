// English copy of the token access screen and the token admin screen.

export const tokenAccessEnCatalog: Readonly<Record<string, string>> = {
  "audit:nav.tokenAccess": "Token log",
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
  "screen:api-tokens-admin.title": "All tokens",
  "personal-access-tokens:nav.admin": "All tokens",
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
  "personal-access-tokens:entity:__action-form__:field:kind": "What is it for?",
  "personal-access-tokens:entity:__action-form__:field:kind:option:api":
    "Own programs and scripts (HTTP API)",
  "personal-access-tokens:entity:__action-form__:field:kind:option:mcp":
    "AI tools such as Claude or n8n (MCP)",
  "pat.create.reauth": "Confirm it is you",
  "pat.errors.reauthCodeUnsupported":
    "Tokens cannot be created for an account whose second factor is a code by mail. Use an authenticator app instead.",
  "pat.create.submit": "Create token",
  "pat.create.title": "Create a new token",
  "pat.create.description.mcp":
    "A token is a secret key for an AI tool such as Claude or n8n. With it, the tool can read what you tick below, and nothing else. You can revoke it at any time.",
  "pat.create.description.api":
    "A token is a secret key for your own programs and scripts. It can do what you tick below, in your name. You can revoke it at any time.",
  "pat.create.description.both":
    "A token is a secret key for an AI tool or for your own programs. It can only do what you tick below. You can revoke it at any time.",
  "pat.create.help.name": "So you recognise it later, e.g. “n8n weekly report”.",
  "pat.create.help.kind":
    "AI tools only read approved data, without personal data, and for 90 days at most.",
  "pat.create.help.expiresInDays": "After that the token stops working and you create a new one.",
  "pat.create.help.expiresInDays.mcp":
    "At most 90 days. After that the token stops working and you create a new one.",
  "pat.create.help.currentPassword": "The password you sign in with here.",
  "pat.create.scope.readOnly": "Read only, nothing can be changed.",
  "pat.create.reauth.description":
    "A token works without signing in, so we check once more that it is really you.",
  "pat.create.emailCode.send": "Send code",
  "pat.create.emailCode.sent": "We sent you a code by e-mail.",
  "pat.errors.codeInvalid": "The code is wrong or has expired. Request a new one.",
  "pat.errors.emailNotVerified": "Confirm your e-mail address first, then we can send you a code.",
  "pat.created.hint.mcp":
    "Copy the token now, it is shown only this once. Enter the address and the token in your AI tool; if it asks how to sign in, choose “Bearer”. Treat the token like a password and do not send it openly by e-mail or chat. You can revoke it at any time under “My tokens”.",
  "pat.mail.code.subject": "{code} is your code for the access token",
  "pat.mail.code.title": "Confirm creating an access token",
  "pat.mail.code.intro": "Use this code to create an access token:",
  "pat.mail.code.expiry": "The code is valid for {validFor} and can be used once.",
  "pat.mail.code.ignore":
    "Not you? Sign in and check your access tokens under Account & Security. Also change your password.",
  "pat.mail.code.footer":
    "You are getting this e-mail because a code for creating an access token was requested for this address.",
  "pat.created.dismiss": "Done",
  "pat.created.hint":
    "Copy the token now, it is shown only this once. Treat it like a password and do not send it openly by e-mail or chat. You can revoke it at any time under “My tokens”.",
  "pat.created.validUntil": "Valid until",
  "pat.created.address": "Address for the AI tool",
  "pat.created.title": "Token created",
  "pat.created.token": "Your new token",
  "pat.list.col.created": "Created",
  "pat.list.col.expires": "Expires",
  "pat.list.col.name": "Name",
  "pat.list.col.prefix": "Token",
  "pat.list.col.scopes": "Scopes",
  "pat.list.col.status": "Status",
  "pat.list.revoke": "Revoke",
  "pat.list.revoke.confirm": "Revoke this token? Anything using it will stop working.",
  "pat.list.status.active": "Active",
  "pat.list.status.expired": "Expired",
  "pat.list.status.revoked": "Revoked",
};
