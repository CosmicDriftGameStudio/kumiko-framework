import { ACTION_FORM_ENTITY } from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldLabelKey, fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { PAT_FEATURE, PatHandlers } from "./web/constants.ts";
import type { PatScopeConfig } from "./web/scopes.ts";

const mintFieldKey = (field: string): string =>
  fieldLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, field);
const scopeOptionKey = (grant: string): string =>
  fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "scopes", grant);

// The generated scope labels are English only; apps translate them under this key.
export const patScopeOptionKey = (domain: string, level: "read" | "write"): string =>
  scopeOptionKey(`${domain}:${level}`);

// The revoke handler has no entity and no action form, so its title and field label only exist here.
const patRevokeKey = (suffix: string): string => `${PatHandlers.revoke}:${suffix}`;

type LocalizedString = { readonly en: string };

export const PAT_FEATURE_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:api-tokens.title": { en: "Personal Access Tokens" },
  "screen:api-token-create.title": { en: "Create a new token" },

  "pat.list.col.name": { en: "Name" },
  "pat.list.col.prefix": { en: "Token" },
  "pat.list.col.scopes": { en: "Scopes" },
  "pat.list.col.status": { en: "Status" },
  "pat.list.col.created": { en: "Created" },
  "pat.list.col.expires": { en: "Expires" },
  "pat.list.status.active": { en: "Active" },
  "pat.list.status.revoked": { en: "Revoked" },
  "pat.list.status.expired": { en: "Expired" },
  "pat.list.revoke": { en: "Revoke" },
  "pat.list.revoke.confirm": { en: "Revoke this token? Anything using it will stop working." },
  [patRevokeKey("title")]: { en: "Revoke token" },
  [patRevokeKey("field:id")]: { en: "Token" },

  "screen:api-tokens-admin.title": { en: "All access tokens" },
  "personal-access-tokens:nav.admin": { en: "Access tokens" },
  "pat.admin.description": {
    en: "Every access token of this organization, with its owner and when it was last used. Revoke all if a token may have leaked.",
  },
  "pat.admin.col.owner": { en: "Owner" },
  "pat.admin.col.kind": { en: "Used for" },
  "pat.admin.col.lastUsed": { en: "Last used" },
  "pat.admin.col.created": { en: "Created" },
  "pat.admin.col.revoked": { en: "Revoked" },
  "pat.admin.revoked.by": { en: "by {name}" },
  "pat.list.kind.api": { en: "HTTP API" },
  "pat.list.kind.mcp": { en: "MCP" },
  "pat.admin.revokeAll": { en: "Revoke all tokens" },
  "pat.admin.revokeAll.confirm": {
    en: "Revoke all active tokens of this business? They stop working immediately and every automation using one stops. This is final.",
  },
  "pat.admin.log": { en: "Log" },
  "pat.admin.revoke.confirm": {
    en: 'Revoke the token "{name}" ({prefix}) of {owner}? This is final: the token stops working immediately and cannot be reactivated. Everything that uses this token (e.g. automations of {owner}) stops working. {owner} creates a new token in their own account under "API-Tokens".',
  },
  "pat.admin.revoke.done": {
    en: '"{name}" revoked. If it is still needed, create a new token.',
  },
  "pat.admin.revoke": { en: "Revoke token" },
  "pat.admin.empty.title": { en: "No access tokens yet" },
  "pat.admin.empty.hint": { en: "Tokens that members create will show up here." },
  "pat.admin.search": { en: "Search token name or prefix" },
  "pat.errors.mcpTokenLimitReached": {
    en: "You already have {maxTokens} active MCP tokens. Revoke one before creating another.",
  },
  "pat.errors.mcpNotEnabled": { en: "MCP is not enabled for your account." },
  "pat.errors.kindNotAllowed": {
    en: "This app does not offer tokens of this kind.",
  },
  "pat.errors.mcpLifetimeTooLong": {
    en: "An MCP token may be valid for {maxDays} days at most. Choose a shorter lifetime.",
  },

  "pat.create.title": { en: "Create a new token" },
  "pat.create.submit": { en: "Create token" },
  "pat.create.reauth": { en: "Confirm your identity" },
  "pat.errors.reauthCodeUnsupported": {
    en: "Tokens cannot be created for an account whose second factor is a code by mail. Use an authenticator app instead.",
  },

  "pat.created.title": { en: "Token created" },
  "pat.created.token": { en: "Your new token" },
  "pat.created.hint": { en: "Copy this token now — for security it is shown only this once." },
  "pat.created.dismiss": { en: "Done" },

  // Field labels for the secretMint's synthesized pseudo-entity
  // (`__action-form__`, see action-form-shim.ts) — required by the i18n
  // boot-validator (requiredKeysFromScreen); the declarative renderer
  // resolves these through the schema payload, not a client component's t().
  [mintFieldKey("name")]: { en: "Name" },
  [mintFieldKey("kind")]: { en: "Used for" },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "api")]: {
    en: "HTTP API (scripts and integrations)",
  },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "mcp")]: {
    en: "MCP (AI agents, shorter lifetime, daily row limit)",
  },
  [mintFieldKey("scopes")]: { en: "Per-API access" },
  [mintFieldKey("expiresInDays")]: { en: "Expires in (days)" },
  [mintFieldKey("currentPassword")]: { en: "Password (to confirm)" },
  [mintFieldKey("mfaCode")]: { en: "Two-step verification code (if enabled)" },
};

// Per-grant-option labels for the mint form's `scopes` multiSelect —
// "<domain> (read)" / "<domain> (read & write)", matching the wording the
// former custom screen showed. `def.label` is an app-authored raw display
// string (not itself an i18n key).
export function patScopeOptionTranslations(
  scopes: PatScopeConfig,
): Readonly<Record<string, LocalizedString>> {
  const out: Record<string, LocalizedString> = {};
  for (const [domain, def] of Object.entries(scopes)) {
    out[scopeOptionKey(`${domain}:read`)] = { en: `${def.label} (read)` };
    if (def.write && def.write.length > 0) {
      out[scopeOptionKey(`${domain}:write`)] = { en: `${def.label} (read & write)` };
    }
  }
  return out;
}
