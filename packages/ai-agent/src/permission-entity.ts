// ai-agent-permission — per-user or per-tenant override of the "ask"
// default for a handler the agent's tool loop might call. Read by
// permissions.ts (resolvePermission/loadPermissionRules), written by
// feature.ts's `ai-agent:write:set-permission` / `:approve-always`.

import { entityTableFromRegistry, type SchemaTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSelectField,
  createTextField,
  type Registry,
} from "@cosmicdrift/kumiko-framework/engine";

import {
  PERMISSION_DECISIONS,
  PERMISSION_SCOPES,
  type PermissionDecision,
  type PermissionScope,
} from "./constants.ts";

export const AI_AGENT_PERMISSION_ENTITY_NAME = "ai-agent-permission";

export const aiAgentPermissionEntity = createEntity({
  name: AI_AGENT_PERMISSION_ENTITY_NAME,
  table: "ai_agent_permissions",
  fields: {
    handlerQn: createTextField({
      required: true,
      filterable: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    scope: createSelectField({
      options: PERMISSION_SCOPES,
      required: true,
      filterable: true,
    }),
    // Required with a "" default (not nullable) for tenant-scoped rules:
    // Postgres treats NULL as distinct in a unique index, so a nullable
    // column would let duplicate tenant rules for the same handlerQn through.
    ownerUserId: createTextField({
      required: true,
      default: "",
      sortable: true,
      personal: "ref",
    }),
    decision: createSelectField({ options: PERMISSION_DECISIONS, required: true }),
  },
  indexes: [
    {
      columns: ["tenantId", "scope", "ownerUserId", "handlerQn"],
      unique: true,
      name: "ai_agent_permissions_tenant_scope_owner_handler_uniq",
    },
  ],
});

export const aiAgentPermissionTableFromRegistry = (registry: Registry): SchemaTable =>
  entityTableFromRegistry(registry, AI_AGENT_PERMISSION_ENTITY_NAME, aiAgentPermissionEntity);

export type AiAgentPermissionRow = {
  readonly id: string;
  readonly handlerQn: string;
  readonly scope: PermissionScope;
  readonly ownerUserId: string;
  readonly decision: PermissionDecision;
};
