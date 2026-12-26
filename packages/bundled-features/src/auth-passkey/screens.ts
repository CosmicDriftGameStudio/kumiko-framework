import {
  type ActionFormScreenDefinition,
  i18nKey,
  MAX_LIST_LIMIT,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  AUTH_PASSKEY_MINE_SCREEN_ID,
  AUTH_PASSKEY_RENAME_SCREEN_ID,
  AuthPasskeyHandlers,
  AuthPasskeyQueries,
} from "./web/constants.ts";

const OWN_PASSKEYS_ACCESS = {
  openToAll: {
    reason:
      "each signed-in user lists, renames and deletes only their own passkeys, mirroring the list/rename/delete handlers",
  },
} as const;

// Adding a passkey needs navigator.credentials, so the add button is a custom dashboard panel (PasskeyAddPanel).
export const passkeyMineScreen: ProjectionListScreenDefinition = {
  id: AUTH_PASSKEY_MINE_SCREEN_ID,
  type: "projectionList",
  description: i18nKey("auth.passkey.list.description"),
  query: AuthPasskeyQueries.list,
  pagination: false,
  pageSize: MAX_LIST_LIMIT,
  // A handful of passkeys is not worth an export or a view menu; each option overrides an app-wide default that would open it.
  table: {
    export: undefined,
    columnPicker: false,
    pinning: false,
    resizing: false,
    density: undefined,
  },
  emptyState: {
    title: i18nKey("auth.passkey.list.empty"),
    description: i18nKey("auth.passkey.list.emptyHint"),
  },
  columns: [
    { field: "name", label: i18nKey("auth.passkey.list.col.name") },
    {
      field: "createdAt",
      label: i18nKey("auth.passkey.list.col.createdAt"),
      renderer: { format: "timestamp" },
    },
    {
      field: "lastUsedAt",
      label: i18nKey("auth.passkey.list.col.lastUsedAt"),
      emptyPlaceholder: "—",
      renderer: { format: "timestamp" },
    },
  ],
  rowActions: [
    {
      kind: "drawer",
      id: "rename",
      label: i18nKey("auth.passkey.list.rename"),
      screen: AUTH_PASSKEY_RENAME_SCREEN_ID,
      params: { pick: ["id", "name"] },
    },
    {
      kind: "writeHandler",
      id: "delete",
      label: i18nKey("auth.passkey.list.delete"),
      handler: AuthPasskeyHandlers.remove,
      style: "danger",
      confirm: { key: "auth.passkey.list.delete.confirm", params: { name: "name" } },
      confirmTitle: "auth.passkey.list.delete.title",
      successMessage: "auth.passkey.list.delete.done",
    },
  ],
  access: OWN_PASSKEYS_ACCESS,
  dormant: true,
};

export const passkeyRenameScreen: ActionFormScreenDefinition = {
  id: AUTH_PASSKEY_RENAME_SCREEN_ID,
  type: "actionForm",
  handler: AuthPasskeyHandlers.rename,
  fields: {
    id: { type: "text", required: true },
    name: { type: "text", required: true, minLength: 1, maxLength: 100 },
  },
  layout: { sections: [{ fields: [{ field: "id", visible: false }, "name"] }] },
  fieldLabels: { name: i18nKey("auth.passkey.field.name") },
  submitLabel: i18nKey("auth.passkey.rename.submit"),
  successMessage: i18nKey("auth.passkey.rename.done"),
  cancelTarget: false,
  access: OWN_PASSKEYS_ACCESS,
  dormant: true,
};
