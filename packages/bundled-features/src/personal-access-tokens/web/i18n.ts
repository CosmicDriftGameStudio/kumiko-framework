import { ACTION_FORM_ENTITY } from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldLabelKey, fieldOptionLabelKey } from "@cosmicdrift/kumiko-renderer/headless";
import { PAT_FEATURE, PatHandlers } from "./constants.ts";
import type { PatScopeConfig } from "./scopes.ts";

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

export const patScopeLabelKey = (domain: string): string => `${scopeOptionKey(domain)}:label`;

// Only registered when the app declares `summary`.
export const patScopeSummaryKey = (domain: string, level: "read" | "write"): string =>
  `${patScopeOptionKey(domain, level)}:summary`;

// The revoke handler has no entity and no action form, so its title and field label only exist here.
const patRevokeKey = (suffix: string): string => `${PatHandlers.revoke}:${suffix}`;

type LocalizedString = { readonly en: string };

export const PAT_FEATURE_I18N: Readonly<Record<string, LocalizedString>> = {
  "screen:api-tokens.title": { en: "My tokens" },
  "screen:api-token-create.title": { en: "Create a new token" },

  "pat.list.col.name": { en: "Name" },
  "pat.list.col.prefix": { en: "Token" },
  "pat.list.col.scopes": { en: "Scopes" },
  "pat.list.col.status": { en: "Status" },
  "pat.list.col.created": { en: "Created" },
  "pat.list.col.expires": { en: "Expires" },
  "pat.list.lastUsed.never": { en: "Never" },
  "pat.list.status.active": { en: "Active" },
  "pat.list.status.revoked": { en: "Revoked" },
  "pat.list.status.expired": { en: "Expired" },
  "pat.list.revoke": { en: "Revoke" },
  "pat.list.revoke.confirm": { en: "Revoke this token? Anything using it will stop working." },
  [patRevokeKey("title")]: { en: "Revoke token" },
  [patRevokeKey("field:id")]: { en: "Token" },

  "screen:api-tokens-admin.title": { en: "All tokens" },
  "personal-access-tokens:nav.admin": { en: "All tokens" },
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
    en: 'Revoke the token "{name}" ({prefix}) of {owner}? This is final: the token stops working immediately and cannot be reactivated. Everything that uses this token (e.g. automations of {owner}) stops working. {owner} creates a new token in their own account under "My tokens".',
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
  "pat.errors.notAMember": { en: "This user is not a member of the tenant." },
  "pat.errors.unknownScope": { en: "This scope is not offered by the app." },
  "pat.errors.tokenNotActive": { en: "This token is revoked or unknown." },
  "pat.errors.mcpLifetimeTooLong": {
    en: "An MCP token may be valid for {maxDays} days at most. Choose a shorter lifetime.",
  },

  "pat.create.title": { en: "Create a new token" },
  "pat.create.submit": { en: "Create token" },
  "pat.create.description.mcp": {
    en: "A token is a secret key for an AI tool such as Claude or n8n. The tool signs in with it without knowing your password and acts in your name. You can revoke it at any time.",
  },
  "pat.create.description.api": {
    en: "A token is a secret key for a program or script. It signs in with it without knowing your password and acts in your name. You can revoke it at any time.",
  },
  "pat.create.description.both": {
    en: "A token is a secret key for an AI tool, a program or a script. It signs in with it without knowing your password and acts in your name. You can revoke it at any time.",
  },
  "pat.create.allRequired": { en: "All fields are required." },
  "pat.create.help.name": {
    en: "This is how you recognise it in the list later, for example the name of the program.",
  },
  "pat.create.help.kind": {
    en: "AI tools only get approved data, without personal data.",
  },
  "pat.create.expiresInDays.until": { en: "days, so until {date}" },
  "pat.create.help.expiresInDays": {
    en: "{defaultDays} days are recommended. The longer it is valid, the longer someone who gets hold of it can misuse it.",
  },
  "pat.create.help.expiresInDays.year": { en: "For one year, enter 365." },
  "pat.create.help.scopes": { en: "Only allow what the program really needs." },
  "pat.create.level.none": { en: "No access" },
  "pat.create.level.read": { en: "Read" },
  "pat.create.level.write": { en: "Read and change" },
  "pat.create.scope.readOnly": { en: "Read only, nothing can be changed." },
  "pat.create.noScopes": {
    en: "Your role has no access that a token could use, so you cannot create one. Ask an administrator of your team.",
  },
  "pat.create.error.chooseAccess": { en: "Choose at least one access above." },
  "pat.create.reauthNote": {
    en: "After “Create token” you see the token only once, to copy it. If you signed in more than 5 minutes ago, you first briefly confirm that it is you.",
  },

  "pat.create.summary.title": { en: "What this token may do" },
  "pat.create.summary.live": { en: "changes with your selection" },
  "pat.create.summary.validUntil": { en: "valid until {date}" },
  "pat.create.summary.noAccess.rest": { en: "No access to anything else" },
  "pat.create.summary.noAccess.restExamples": {
    en: "No access to anything else, for example {examples}",
  },
  "pat.create.summary.noAccess.areas": { en: "No access to {areas} and everything else" },
  "pat.create.summary.noAccess.areasExamples": {
    en: "No access to {areas} and everything else, for example {examples}",
  },
  "pat.create.summary.ownRights": {
    en: "It can never do more than you. If you lose a permission, it loses it too.",
  },
  "pat.create.ends.title": { en: "When it stops working" },
  "pat.create.ends.intro": {
    en: "It is tied to your account. In these cases the program can no longer get in until a new token is entered there:",
  },
  "pat.create.ends.expiry": { en: "after {date}." },
  "pat.create.ends.reminder": { en: "We remind you by e-mail {days} days before." },
  "pat.create.ends.password": {
    en: "when you change your password or your two-step verification",
  },
  "pat.create.ends.leave": {
    en: "when you leave the team. Then someone else on the team creates a new token.",
  },
  "pat.create.ends.revoke": { en: "immediately when you revoke it under “My tokens”" },

  "pat.created.title": { en: "Token created" },
  "pat.created.token": { en: "New token" },
  "pat.created.hint": { en: "Copy the token now, you cannot see it again later." },
  "pat.created.help.token": {
    en: "Treat it like a password: keep it in a password manager and share it only that way, never by e-mail or chat. You can revoke it at any time under “My tokens”.",
  },
  "pat.created.help.address": {
    en: "Enter this address and the token in your AI tool. If it asks how to sign in, choose “Bearer”.",
  },
  "pat.created.address": { en: "Address for the AI tool" },
  "pat.created.apiAddress": { en: "API address" },
  "pat.created.validUntil": { en: "Valid until" },
  "pat.created.next.title": { en: "What you do now" },
  "pat.created.next.enterToken": {
    en: "Enter the token in your program where it asks for “Token” or “API key”. You don't know where that is? Ask the person you got the program from.",
  },
  "pat.created.next.enterAddress": { en: "If it also asks for an address, use this one:" },
  "pat.created.example.title": { en: "Example for developers" },
  "pat.created.example.hint": {
    en: "It only reads data and changes nothing. Store the token as the secret variable API_TOKEN, never in your code.",
  },
  "pat.created.example.command": { en: "Command (curl)" },
  "pat.created.example.guide": { en: "Guide" },
  "pat.created.dismiss": { en: "Done" },
  "pat.created.leave.title": { en: "Have you saved the token?" },
  "pat.created.leave.body": {
    en: "You have not copied it yet. If you close now, you will not see it again.",
  },
  "pat.created.leave.confirm": { en: "Yes, close" },
  "pat.created.leave.back": { en: "Back to the token" },

  // The mail has no button, so its text describes the way.
  "pat.mail.expiry.subject": { en: "Your token “{name}” expires on {date}" },
  "pat.mail.expiry.body": {
    en: "After that the program can no longer use it. Create a new token beforehand and enter it there. If you no longer need it, you don't have to do anything.",
  },
  "pat.mail.expiry.path": {
    en: "To create a new one, open “My tokens” in the app.",
  },

  [mintFieldKey("name")]: { en: "Name" },
  [mintFieldKey("kind")]: { en: "What is it for?" },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "api")]: {
    en: "Own programs and scripts (HTTP API)",
  },
  [fieldOptionLabelKey(PAT_FEATURE, ACTION_FORM_ENTITY, "kind", "mcp")]: {
    en: "AI tools such as Claude or n8n (MCP)",
  },
  [mintFieldKey("scopes")]: { en: "What may it access?" },
  [mintFieldKey("expiresInDays")]: { en: "How long is it valid?" },
};

// `def.label`, `def.description` and `def.summary` are app-authored raw strings, not i18n keys.
export function patScopeOptionTranslations(
  scopes: PatScopeConfig,
): Readonly<Record<string, LocalizedString>> {
  const out: Record<string, LocalizedString> = {};
  for (const [domain, def] of Object.entries(scopes)) {
    const hasWrite = def.write !== undefined && def.write.length > 0;
    out[patScopeLabelKey(domain)] = { en: def.label };
    out[scopeOptionKey(`${domain}:read`)] = { en: hasWrite ? `${def.label} (read)` : def.label };
    if (hasWrite) {
      out[scopeOptionKey(`${domain}:write`)] = { en: `${def.label} (read and change)` };
    }
    if (def.summary !== undefined) {
      out[patScopeSummaryKey(domain, "read")] = { en: def.summary.read };
      if (hasWrite && def.summary.write !== undefined) {
        out[patScopeSummaryKey(domain, "write")] = { en: def.summary.write };
      }
    }
    if (def.description !== undefined) {
      out[patScopeDescriptionKey(domain)] = { en: def.description };
    }
  }
  return out;
}
