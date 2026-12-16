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

// Option description next to the option label. One key per domain: its read and write option share the text.
export const patScopeDescriptionKey = (domain: string): string =>
  `${scopeOptionKey(domain)}:description`;
export const PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY = "pat.create.scope.readOnly";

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
  "pat.errors.kindNotAllowed": {
    en: "This app does not offer tokens of this kind.",
  },
  "pat.errors.mcpLifetimeTooLong": {
    en: "An MCP token may be valid for {maxDays} days at most. Choose a shorter lifetime.",
  },

  "pat.create.title": { en: "Create a new token" },
  "pat.create.submit": { en: "Create token" },
  "pat.create.description.mcp": {
    en: "A token is a secret key for an AI tool such as Claude or n8n. With it, the tool can read what you tick below, and nothing else. You can revoke it at any time.",
  },
  "pat.create.description.api": {
    en: "A token is a secret key for your own programs and scripts. It can do what you tick below, in your name. You can revoke it at any time.",
  },
  "pat.create.description.both": {
    en: "A token is a secret key for an AI tool or for your own programs. It can only do what you tick below. You can revoke it at any time.",
  },
  "pat.create.help.name": { en: "So you recognise it later, e.g. \u201Cn8n weekly report\u201D." },
  "pat.create.help.kind": {
    en: "AI tools only read approved data, without personal data, and for 90 days at most.",
  },
  "pat.create.help.expiresInDays": {
    en: "After that the token stops working and you create a new one.",
  },
  "pat.create.help.expiresInDays.mcp": {
    en: "At most 90 days. After that the token stops working and you create a new one.",
  },
  "pat.create.help.currentPassword": { en: "The password you sign in with here." },
  "pat.create.scope.readOnly": { en: "Read only, nothing can be changed." },
  "pat.create.reauth": { en: "Confirm it is you" },
  "pat.create.reauth.description": {
    en: "A token works without signing in, so we check once more that it is really you.",
  },
  "pat.create.emailCode.send": { en: "Send code" },
  "pat.create.emailCode.sent": { en: "We sent you a code by e-mail." },
  "pat.errors.reauthCodeUnsupported": {
    en: "Tokens cannot be created for an account whose second factor is a code by mail. Use an authenticator app instead.",
  },
  "pat.errors.codeInvalid": { en: "The code is wrong or has expired. Request a new one." },
  "pat.errors.emailNotVerified": {
    en: "Confirm your e-mail address first, then we can send you a code.",
  },

  "pat.created.title": { en: "Token created" },
  "pat.created.token": { en: "Your new token" },
  "pat.created.hint": {
    en: "Copy the token now, it is shown only this once. Treat it like a password and do not send it openly by e-mail or chat. You can revoke it at any time in the token list.",
  },
  "pat.created.hint.mcp": {
    en: "Copy the token now, it is shown only this once. Enter the address and the token in your AI tool; if it asks how to sign in, choose “Bearer”. Treat the token like a password and do not send it openly by e-mail or chat. You can revoke it at any time in the token list.",
  },
  "pat.created.address": { en: "Address for the AI tool" },
  "pat.created.validUntil": { en: "Valid until" },
  "pat.created.dismiss": { en: "Done" },

  // Field labels for the secretMint's synthesized pseudo-entity
  // (`__action-form__`, see action-form-shim.ts) — required by the i18n
  // boot-validator (requiredKeysFromScreen); the declarative renderer
  // resolves these through the schema payload, not a client component's t().
  [mintFieldKey("name")]: { en: "Name" },
  [mintFieldKey("kind")]: { en: "What is it for?" },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "api")]: {
    en: "Own programs and scripts (HTTP API)",
  },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "mcp")]: {
    en: "AI tools such as Claude or n8n (MCP)",
  },
  [mintFieldKey("scopes")]: { en: "What may it access?" },
  [mintFieldKey("expiresInDays")]: { en: "Valid for (days)" },
  [mintFieldKey("currentPassword")]: { en: "Your password" },
  [mintFieldKey("mfaCode")]: { en: "Code from your authenticator app" },
  [mintFieldKey("emailCode")]: { en: "Code from the e-mail" },
  // Hidden helper fields; the boot validator still wants a label for each form field.
  [mintFieldKey("emailRequestId")]: { en: "E-mail code request" },
  [mintFieldKey("asksMfaCode")]: { en: "Asks for an authenticator code" },
  [mintFieldKey("asksMailCode")]: { en: "Asks for an e-mail code" },
};

// Per-grant-option labels for the mint form's `scopes` multiSelect. Without a write set the
// label stands alone, otherwise it says what each level allows. `def.label` and `def.description`
// are app-authored raw display strings (not i18n keys themselves).
export function patScopeOptionTranslations(
  scopes: PatScopeConfig,
): Readonly<Record<string, LocalizedString>> {
  const out: Record<string, LocalizedString> = {};
  for (const [domain, def] of Object.entries(scopes)) {
    const hasWrite = def.write !== undefined && def.write.length > 0;
    out[scopeOptionKey(`${domain}:read`)] = { en: hasWrite ? `${def.label} (read)` : def.label };
    if (hasWrite) {
      out[scopeOptionKey(`${domain}:write`)] = { en: `${def.label} (read and change)` };
    }
    if (def.description !== undefined) {
      out[patScopeDescriptionKey(domain)] = { en: def.description };
    }
  }
  return out;
}
