import {
  access,
  i18nKey,
  MAX_LIST_LIMIT,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ACTION_FORM_ENTITY,
  type CustomScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fieldOptionLabelKeyPrefix } from "@cosmicdrift/kumiko-renderer/headless";
import {
  PAT_ADMIN_SCREEN_ID,
  PAT_DEFAULT_KINDS,
  PAT_FEATURE,
  PAT_MINT_SCREEN_ID,
  PAT_SCREEN_ID,
  PatHandlers,
  type PatKind,
  PatQueries,
} from "./web/constants.ts";

const PAT_STATUS_OPTION_KEY_PREFIX = "pat.list.status.";
// Same keys the create screen's scope levels resolve through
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

// A coloured badge, so "Revoked" reads as a state and not as the button of the same name.
const PAT_STATUS_RENDERER = {
  format: "enumOption",
  keyPrefix: PAT_STATUS_OPTION_KEY_PREFIX,
  tones: { active: "ok", expired: "neutral", revoked: "bad" },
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
    {
      field: "prefix",
      label: i18nKey("pat.list.col.prefix"),
      sortable: false,
      hideOnNarrow: true,
    },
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
      renderer: PAT_STATUS_RENDERER,
    },
    {
      field: "createdAt",
      label: i18nKey("pat.list.col.created"),
      hideOnNarrow: true,
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "short" },
    },
    {
      field: "expiresAt",
      label: i18nKey("pat.list.col.expires"),
      cardLabel: true,
      narrowInline: true,
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "short" },
    },
    {
      field: "lastUsedAt",
      label: i18nKey("pat.admin.col.lastUsed"),
      sortable: false,
      cardLabel: true,
      narrowInline: true,
      // As emptyLabel, not emptyPlaceholder: a phone card leaves out a column with a placeholder.
      renderer: {
        format: "timestamp",
        dateStyle: "short",
        timeStyle: "short",
        emptyLabel: i18nKey("pat.list.lastUsed.never"),
      },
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

export function createPatCreateScreen(
  kinds: readonly PatKind[] = PAT_DEFAULT_KINDS,
): CustomScreenDefinition {
  const mcpOnly = kinds.length === 1 && kinds[0] === "mcp";
  return {
    id: PAT_MINT_SCREEN_ID,
    type: "custom",
    native: "web-only",
    renderer: { react: { __component: PAT_MINT_SCREEN_ID } },
    listScreenId: PAT_SCREEN_ID,
    agent: { expose: false },
    visibleWhen: PAT_SCREEN_VISIBLE_WHEN,
    description: i18nKey(
      kinds.length > 1
        ? "pat.create.description.both"
        : mcpOnly
          ? "pat.create.description.mcp"
          : "pat.create.description.api",
    ),
    access: {
      openToAll: {
        reason:
          "each signed-in user creates a token for their own account only, mirroring the create handler",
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
      renderer: PAT_STATUS_RENDERER,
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
