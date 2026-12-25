import {
  type ActionFormScreenDefinition,
  createSelectField,
  createTextField,
  type EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  ADMIN_SCREEN_ACCESS as ADMIN_ACCESS,
  AI_AGENT_FEATURE_NAME,
  CALLER_SCREEN_ACCESS as CALLER_ACCESS,
  MY_PERMISSIONS_SCREEN_ID,
  PERMISSION_DECISIONS,
  PERMISSION_SCOPES,
  SET_PERMISSION_QN,
} from "./constants.ts";
import { AI_AGENT_PERMISSION_ENTITY_NAME } from "./permission-entity.ts";

export { MY_PERMISSIONS_SCREEN_ID };
export const PERMISSIONS_SCREEN_ID = "permissions";
export const SET_MY_PERMISSION_SCREEN_ID = "set-my-permission";
export const SET_TENANT_PERMISSION_SCREEN_ID = "set-tenant-permission";

// Mirrors fieldOptionLabelKeyPrefix() from @cosmicdrift/kumiko-renderer/headless, which
// this package doesn't depend on — verified against selectFacetOptionKey's
// prefix in kumiko-framework's required-surface-keys.ts instead of guessing.
function permissionOptionKeyPrefix(field: string): string {
  return `${AI_AGENT_FEATURE_NAME}:entity:${AI_AGENT_PERMISSION_ENTITY_NAME}:field:${field}:option:`;
}

export const setMyPermissionScreen: ActionFormScreenDefinition = {
  id: SET_MY_PERMISSION_SCREEN_ID,
  type: "actionForm",
  handler: SET_PERMISSION_QN,
  fields: {
    handlerQn: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    decision: createSelectField({ options: PERMISSION_DECISIONS, required: true }),
  },
  layout: {
    sections: [{ fields: ["handlerQn", "decision"] }],
  },
  access: CALLER_ACCESS,
  redirect: MY_PERMISSIONS_SCREEN_ID,
  cancelTarget: MY_PERMISSIONS_SCREEN_ID,
};

export const setTenantPermissionScreen: ActionFormScreenDefinition = {
  id: SET_TENANT_PERMISSION_SCREEN_ID,
  type: "actionForm",
  handler: SET_PERMISSION_QN,
  fields: {
    handlerQn: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    scope: createSelectField({ options: PERMISSION_SCOPES, required: true }),
    decision: createSelectField({ options: PERMISSION_DECISIONS, required: true }),
  },
  layout: {
    sections: [{ fields: ["handlerQn", "scope", "decision"] }],
  },
  access: ADMIN_ACCESS,
  redirect: PERMISSIONS_SCREEN_ID,
  cancelTarget: PERMISSIONS_SCREEN_ID,
};

export const myPermissionsScreen: EntityListScreenDefinition = {
  id: MY_PERMISSIONS_SCREEN_ID,
  type: "entityList",
  entity: AI_AGENT_PERMISSION_ENTITY_NAME,
  access: CALLER_ACCESS,
  columns: [
    "handlerQn",
    {
      field: "scope",
      renderer: { format: "enumOption", keyPrefix: permissionOptionKeyPrefix("scope") },
    },
    {
      field: "decision",
      renderer: { format: "enumOption", keyPrefix: permissionOptionKeyPrefix("decision") },
    },
  ],
  rowActions: [
    {
      kind: "navigate",
      id: "edit",
      label: "ai-agent:action.editPermission",
      screen: SET_MY_PERMISSION_SCREEN_ID,
      params: { pick: ["handlerQn", "decision"] },
      visible: { field: "scope", ne: "tenant" },
      rowClick: true,
    },
  ],
  toolbarActions: [
    {
      kind: "navigate",
      id: "new",
      label: "ai-agent:action.newPermission",
      screen: SET_MY_PERMISSION_SCREEN_ID,
      style: "primary",
    },
  ],
  // No searchable field on ai-agent-permission — omitted (not `false`, which
  // the boot-validator rejects for operator lists outside a fixed whitelist).
  defaultSort: { field: "handlerQn", dir: "asc" },
};

export const permissionsScreen: EntityListScreenDefinition = {
  id: PERMISSIONS_SCREEN_ID,
  type: "entityList",
  entity: AI_AGENT_PERMISSION_ENTITY_NAME,
  access: ADMIN_ACCESS,
  columns: [
    "ownerUserId",
    "handlerQn",
    {
      field: "scope",
      renderer: { format: "enumOption", keyPrefix: permissionOptionKeyPrefix("scope") },
    },
    {
      field: "decision",
      renderer: { format: "enumOption", keyPrefix: permissionOptionKeyPrefix("decision") },
    },
  ],
  rowActions: [
    {
      kind: "navigate",
      id: "edit",
      label: "ai-agent:action.editTenantPermission",
      screen: SET_TENANT_PERMISSION_SCREEN_ID,
      params: { pick: ["handlerQn", "scope", "decision"] },
      // ownerUserId is server-derived from the caller (set-permission), so an
      // admin editing another user's per-user rule would write their own.
      // Per-user rules stay owner-managed on `my-permissions`.
      visible: { field: "scope", eq: "tenant" },
      rowClick: true,
    },
  ],
  toolbarActions: [
    {
      kind: "navigate",
      id: "new",
      label: "ai-agent:action.newTenantPermission",
      screen: SET_TENANT_PERMISSION_SCREEN_ID,
      style: "primary",
    },
  ],
  defaultSort: { field: "ownerUserId", dir: "asc" },
};
