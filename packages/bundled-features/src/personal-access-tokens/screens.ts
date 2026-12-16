import {
  access,
  i18nKey,
  MAX_LIST_LIMIT,
  type ProjectionListScreenDefinition,
  type SecretMintScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { ACTION_FORM_ENTITY } from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldOptionLabelKeyPrefix } from "@cosmicdrift/kumiko-renderer/headless";
import { PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY, patScopeDescriptionKey } from "./i18n.ts";
import {
  MCP_TOKEN_MAX_DAYS_CEILING,
  PAT_ADMIN_SCREEN_ID,
  PAT_FEATURE,
  PAT_KINDS,
  PAT_MAX_EXPIRES_IN_DAYS,
  PAT_MINT_SCREEN_ID,
  PAT_SCREEN_ID,
  PatHandlers,
  type PatKind,
  PatQueries,
} from "./web/constants.ts";
import type { PatScopeConfig } from "./web/scopes.ts";

const PAT_STATUS_OPTION_KEY_PREFIX = "pat.list.status.";
// Same keys the mint form's `scopes` multiSelect options resolve through
// (see patScopeOptionTranslations), so list and form show identical labels.
const PAT_SCOPE_OPTION_KEY_PREFIX = fieldOptionLabelKeyPrefix(
  PAT_FEATURE,
  ACTION_FORM_ENTITY,
  "scopes",
);

// Both screens render only for tenants whose tier includes the feature; the
// availability query is rejected by the feature gate otherwise.
const PAT_SCREEN_VISIBLE_WHEN = {
  query: PatQueries.availability,
  field: "enabled",
  eq: true,
} as const;

const PAT_CREATE_ACTION = {
  kind: "navigate",
  id: "create",
  label: i18nKey("pat.create.title"),
  screen: PAT_MINT_SCREEN_ID,
  style: "primary",
  icon: "plus",
} as const;

export const patListScreen: ProjectionListScreenDefinition = {
  id: PAT_SCREEN_ID,
  type: "projectionList",
  agent: { expose: false },
  visibleWhen: PAT_SCREEN_VISIBLE_WHEN,
  query: PatQueries.mine,
  // The `mine` handler honours `limit` only (no offset/total), so a pager would
  // show page 1 forever: send one max-size request and render no pager.
  pagination: false,
  pageSize: MAX_LIST_LIMIT,
  defaultSort: { field: "createdAt", dir: "desc" },
  columns: [
    { field: "name", label: i18nKey("pat.list.col.name") },
    { field: "prefix", label: i18nKey("pat.list.col.prefix"), sortable: false },
    {
      field: "scopes",
      label: i18nKey("pat.list.col.scopes"),
      sortable: false,
      renderer: { format: "enumOption", keyPrefix: PAT_SCOPE_OPTION_KEY_PREFIX },
    },
    {
      field: "status",
      label: i18nKey("pat.list.col.status"),
      sortable: false,
      renderer: { format: "enumOption", keyPrefix: PAT_STATUS_OPTION_KEY_PREFIX },
    },
    {
      field: "createdAt",
      label: i18nKey("pat.list.col.created"),
      hideOnNarrow: true,
      renderer: { format: "timestamp" },
    },
    {
      field: "expiresAt",
      label: i18nKey("pat.list.col.expires"),
      hideOnNarrow: true,
      renderer: { format: "timestamp" },
    },
  ],
  rowActions: [
    {
      kind: "writeHandler",
      id: "revoke",
      label: i18nKey("pat.list.revoke"),
      handler: PatHandlers.revoke,
      style: "danger",
      confirm: i18nKey("pat.list.revoke.confirm"),
      visible: { field: "status", ne: "revoked" },
    },
  ],
  toolbarActions: [PAT_CREATE_ACTION],
  emptyState: {
    title: i18nKey("kumiko.list.empty.title"),
    description: i18nKey("kumiko.list.empty.hint"),
    action: PAT_CREATE_ACTION,
  },
  access: {
    openToAll: {
      reason:
        "each signed-in user views only their own personal access tokens, mirroring the list handler",
    },
  },
  // Self-service settings-area screen, placed by the consuming app's own
  // r.nav() — no nav area to resolve in isolation.
  dormant: true,
};

// Grant-string vocabulary for a scope config's multiSelect field — a
// read-only domain offers only "<domain>:read", one with a non-empty
// `write` set additionally offers "<domain>:write" (matches expandScopes/
// parseGrant in scopes.ts).
export function patGrantOptions(scopes: PatScopeConfig): string[] {
  const out: string[] = [];
  for (const [domain, def] of Object.entries(scopes)) {
    out.push(`${domain}:read`);
    if (def.write && def.write.length > 0) out.push(`${domain}:write`);
  }
  return out;
}

function scopeOptionDescriptions(scopes: PatScopeConfig): Record<string, string> {
  const optionDescriptions: Record<string, string> = {};
  for (const [domain, def] of Object.entries(scopes)) {
    const hasWrite = def.write !== undefined && def.write.length > 0;
    if (def.description !== undefined) {
      const key = patScopeDescriptionKey(domain);
      optionDescriptions[`${domain}:read`] = key;
      if (hasWrite) optionDescriptions[`${domain}:write`] = key;
    } else if (!hasWrite) {
      optionDescriptions[`${domain}:read`] = PAT_SCOPE_READ_ONLY_DESCRIPTION_KEY;
    }
  }
  return optionDescriptions;
}

export function createPatMintScreen(
  scopes: PatScopeConfig,
  kinds: readonly PatKind[] = PAT_KINDS,
): SecretMintScreenDefinition {
  // One allowed kind needs no choice: the handler fills it in.
  const offersKindChoice = kinds.length > 1;
  const mcpOnly = kinds.length === 1 && kinds[0] === "mcp";
  const grantOptions = patGrantOptions(scopes);
  const onlyGrant = grantOptions.length === 1 ? grantOptions[0] : undefined;
  const optionDescriptions = scopeOptionDescriptions(scopes);
  const asksMfaCode = { field: "asksMfaCode", eq: true } as const;
  const asksMailCode = { field: "asksMailCode", eq: true } as const;
  return {
    id: PAT_MINT_SCREEN_ID,
    type: "secretMint",
    agent: { expose: false },
    visibleWhen: PAT_SCREEN_VISIBLE_WHEN,
    description: i18nKey(
      kinds.length > 1
        ? "pat.create.description.both"
        : mcpOnly
          ? "pat.create.description.mcp"
          : "pat.create.description.api",
    ),
    handler: PatHandlers.create,
    // The start value (and which code the account needs) depends on the signed-in user.
    load: { query: PatQueries.createForm },
    fieldDescriptions: {
      name: "pat.create.help.name",
      ...(offersKindChoice && { kind: "pat.create.help.kind" }),
      expiresInDays: mcpOnly
        ? "pat.create.help.expiresInDays.mcp"
        : "pat.create.help.expiresInDays",
      currentPassword: "pat.create.help.currentPassword",
    },
    fields: {
      name: { type: "text", required: true, maxLength: 120 },
      ...(offersKindChoice && {
        kind: { type: "select", options: [...kinds], default: kinds[0], required: true },
      }),
      scopes: {
        type: "multiSelect",
        required: true,
        display: "checkboxes",
        options: grantOptions,
        ...(onlyGrant !== undefined && { default: [onlyGrant] }),
      },
      expiresInDays: {
        type: "number",
        integer: true,
        required: true,
        min: 1,
        max: mcpOnly ? MCP_TOKEN_MAX_DAYS_CEILING : PAT_MAX_EXPIRES_IN_DAYS,
      },
      currentPassword: { type: "text", required: true, format: "password", sensitive: true },
      mfaCode: { type: "text" },
      emailCode: { type: "text" },
      emailRequestId: { type: "text" },
      asksMfaCode: { type: "boolean" },
      asksMailCode: { type: "boolean" },
    },
    layout: {
      sections: [
        {
          fields: [
            "name",
            ...(offersKindChoice ? ["kind"] : []),
            "expiresInDays",
            { field: "scopes", optionDescriptions },
          ],
        },
        // Separate section: create.write requires the password (+ the second factor, if the
        // account has one) even though the request is already session-authed.
        {
          title: i18nKey("pat.create.reauth"),
          description: i18nKey("pat.create.reauth.description"),
          fields: [
            "currentPassword",
            { field: "mfaCode", visible: asksMfaCode, required: asksMfaCode },
            {
              field: "emailCode",
              visible: asksMailCode,
              required: asksMailCode,
              codeRequest: {
                handler: PatHandlers.createCodeRequest,
                label: "pat.create.emailCode.send",
                sentText: "pat.create.emailCode.sent",
                resultField: "requestId",
                targetField: "emailRequestId",
              },
            },
            { field: "emailRequestId", visible: false },
            { field: "asksMfaCode", visible: false, submit: false },
            { field: "asksMailCode", visible: false, submit: false },
          ],
        },
      ],
    },
    submitLabel: i18nKey("pat.create.submit"),
    reveal: {
      title: i18nKey("pat.created.title"),
      warning: i18nKey(mcpOnly ? "pat.created.hint.mcp" : "pat.created.hint"),
      confirmLabel: i18nKey("pat.created.dismiss"),
      fields: [
        { field: "token", label: i18nKey("pat.created.token"), display: "code", copyable: true },
        { field: "mcpPath", label: i18nKey("pat.created.address"), display: "appUrl" },
        {
          field: "expiresAt",
          label: i18nKey("pat.created.validUntil"),
          display: "date",
          copyable: false,
        },
      ],
    },
    redirect: PAT_SCREEN_ID,
    cancelTarget: PAT_SCREEN_ID,
    access: {
      openToAll: {
        reason:
          "each signed-in user mints a token for their own account only, mirroring the create handler",
      },
    },
  };
}

// The token log belongs to the audit feature, which must not be imported from here; without it the
// action is left out of the client schema.
const PAT_TOKEN_LOG_ROW_ACTION: NonNullable<ProjectionListScreenDefinition["rowActions"]>[number] =
  {
    kind: "navigate",
    id: "log",
    label: i18nKey("pat.admin.log"),
    display: "icon",
    icon: "list",
    screen: "audit:screen:token-access",
    optional: true,
    filter: { field: "tokenId", valueField: "id", labelField: "name" },
  };

export const patAdminListScreen: ProjectionListScreenDefinition = {
  id: PAT_ADMIN_SCREEN_ID,
  type: "projectionList",
  agent: { expose: false },
  visibleWhen: PAT_SCREEN_VISIBLE_WHEN,
  description: i18nKey("pat.admin.description"),
  query: PatQueries.adminList,
  pagination: "infinite",
  // Finds a token by the name or prefix shown in the list, also among hundreds of tokens.
  searchable: true,
  searchPlaceholder: i18nKey("pat.admin.search"),
  // The query always answers newest first (by id); this only names that order for the boot rule.
  defaultSort: { field: "createdAt", dir: "desc" },
  pageSize: MAX_LIST_LIMIT,
  columns: [
    { field: "name", label: i18nKey("pat.list.col.name"), sortable: false, multiline: true },
    {
      field: "userId",
      label: i18nKey("pat.admin.col.owner"),
      refEntity: "user:user",
      refLabelField: "displayName",
      sortable: false,
    },
    {
      field: "prefix",
      label: i18nKey("pat.list.col.prefix"),
      sortable: false,
      hideOnNarrow: true,
    },
    {
      field: "status",
      label: i18nKey("pat.list.col.status"),
      sortable: false,
      // A coloured badge, so "Revoked" reads as a state and not as the button of the same name.
      renderer: {
        format: "enumOption",
        keyPrefix: PAT_STATUS_OPTION_KEY_PREFIX,
        tones: { active: "ok", expired: "neutral", revoked: "bad" },
      },
    },
    {
      field: "revoked",
      label: i18nKey("pat.admin.col.revoked"),
      sortable: false,
      multiline: true,
      cardLabel: true,
      narrowInline: true,
    },
    {
      field: "lastUsedAt",
      label: i18nKey("pat.admin.col.lastUsed"),
      sortable: false,
      cardLabel: true,
      narrowInline: true,
      emptyPlaceholder: "—",
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "short" },
    },
    {
      field: "expiresAt",
      label: i18nKey("pat.list.col.expires"),
      sortable: false,
      cardLabel: true,
      narrowInline: true,
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "short" },
    },
    {
      field: "createdAt",
      label: i18nKey("pat.admin.col.created"),
      sortable: false,
      hideOnNarrow: true,
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "short" },
    },
  ],
  // Set by the "Manage token" action of the token log; shown as a removable chip.
  facets: [{ type: "param", field: "id", label: i18nKey("pat.list.col.name") }],
  // Log and revoke both stay visible in the row; the revoke button must not hide behind "...".
  rowActionMode: "inline",
  rowActions: [
    PAT_TOKEN_LOG_ROW_ACTION,
    {
      kind: "writeHandler",
      id: "revoke",
      label: i18nKey("pat.admin.revoke"),
      handler: PatHandlers.adminRevoke,
      style: "danger",
      confirm: {
        key: i18nKey("pat.admin.revoke.confirm"),
        params: { name: "name", prefix: "prefix", owner: "ownerName" },
      },
      successMessage: {
        key: i18nKey("pat.admin.revoke.done"),
        params: { name: "name" },
      },
      visible: { field: "status", ne: "revoked" },
    },
  ],
  toolbarActions: [
    {
      kind: "writeHandler",
      id: "revoke-all",
      label: i18nKey("pat.admin.revokeAll"),
      handler: PatHandlers.adminRevokeAll,
      style: "secondary",
      confirm: i18nKey("pat.admin.revokeAll.confirm"),
    },
  ],
  emptyState: {
    title: i18nKey("pat.admin.empty.title"),
    description: i18nKey("pat.admin.empty.hint"),
  },
  access: { roles: access.admin },
};
