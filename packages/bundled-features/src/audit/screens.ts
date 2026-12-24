// Columns, labels and layout shared by the tenant audit log and its all-tenants variant, so the
// two screen pairs cannot drift apart. The all-tenants variant only adds the tenant.

import {
  access,
  i18nKey,
  type ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import type { EditLayout, ListColumnSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  AUDIT_EVENT_CELL_COMPONENT,
  AUDIT_OBJECT_CELL_COMPONENT,
  AUDIT_PURGED_FILE_CELL_COMPONENT,
  AUDIT_RECORD_CELL_COMPONENT,
  AuditQueries,
  INCLUDE_TECHNICAL_FILTER,
  TOKEN_ACCESS_SCREEN_ID,
  TOKEN_REJECTION_REASONS,
} from "./web/constants.ts";

const TENANT_REFERENCE = { refEntity: "tenant:tenant", refLabelField: "name" } as const;
const ACTOR_REFERENCE = { refEntity: "user:user", refLabelField: "displayName" } as const;

const WHEN_COLUMN = {
  field: "createdAt",
  label: i18nKey("audit.log.col.when"),
  renderer: { format: "timestamp" },
} as const satisfies ListColumnSpec;
const TENANT_COLUMN = {
  field: "tenantId",
  label: i18nKey("audit.log.col.tenant"),
  ...TENANT_REFERENCE,
} as const satisfies ListColumnSpec;
const EVENT_RENDERER = { react: { __component: AUDIT_EVENT_CELL_COMPONENT } } as const;
const OBJECT_RENDERER = { react: { __component: AUDIT_OBJECT_CELL_COMPONENT } } as const;
const RECORD_RENDERER = { react: { __component: AUDIT_RECORD_CELL_COMPONENT } } as const;
const PURGED_FILE_RENDERER = {
  react: { __component: AUDIT_PURGED_FILE_CELL_COMPONENT },
} as const;

const TYPE_COLUMN = {
  field: "type",
  label: i18nKey("audit.log.col.type"),
  renderer: EVENT_RENDERER,
} as const satisfies ListColumnSpec;
const OBJECT_COLUMN = {
  field: "aggregateType",
  label: i18nKey("audit.log.col.aggregateType"),
  renderer: OBJECT_RENDERER,
  hideOnNarrow: true,
} as const satisfies ListColumnSpec;
const ACTOR_COLUMN = {
  field: "createdBy",
  label: i18nKey("audit.log.col.actor"),
  ...ACTOR_REFERENCE,
} as const satisfies ListColumnSpec;

export const AUDIT_LOG_COLUMNS = [WHEN_COLUMN, TYPE_COLUMN, OBJECT_COLUMN, ACTOR_COLUMN] as const;
export const AUDIT_LOG_ALL_TENANTS_COLUMNS = [
  WHEN_COLUMN,
  TENANT_COLUMN,
  TYPE_COLUMN,
  OBJECT_COLUMN,
  ACTOR_COLUMN,
] as const;

export const AUDIT_LOG_DATE_RANGE_FACET = {
  type: "dateRange",
  field: "createdAt",
  label: i18nKey("audit.log.col.when"),
  params: { from: "from", to: "to" },
} as const;

const AUDIT_LOG_DATE_RANGE_FACET_OCCURRED = {
  type: "dateRange",
  field: "occurredAt",
  label: i18nKey("audit.log.col.when"),
  params: { from: "from", to: "to" },
} as const;

export const AUDIT_LOG_TECHNICAL_FACET = {
  type: "select",
  field: "type",
  label: i18nKey("audit.log.facet.technical"),
  options: [
    { value: INCLUDE_TECHNICAL_FILTER, label: i18nKey("audit.log.facet.technical.include") },
  ],
} as const;

export const AUDIT_LOG_TENANT_FACET = {
  type: "reference",
  field: "tenantId",
  label: i18nKey("audit.log.col.tenant"),
  entity: TENANT_REFERENCE.refEntity,
  labelField: TENANT_REFERENCE.refLabelField,
} as const;

export const AUDIT_LOG_PERSON_FACET = {
  type: "reference",
  field: "createdBy",
  label: i18nKey("audit.log.col.actor"),
  entity: ACTOR_REFERENCE.refEntity,
  labelField: ACTOR_REFERENCE.refLabelField,
} as const;

export type AuditObjectFacetOption = { readonly value: string; readonly label: string };

// Object types every tenant has; apps add theirs through createAuditFeature({ objectFacetOptions }).
const BUNDLED_OBJECT_FACET_OPTIONS: readonly AuditObjectFacetOption[] = [
  { value: "tenant", label: i18nKey("audit.log.entity.tenant") },
  { value: "tenant-membership", label: i18nKey("audit.log.entity.tenant-membership") },
  { value: "tenant-invitation", label: i18nKey("audit.log.entity.tenant-invitation") },
  { value: "user", label: i18nKey("audit.log.entity.user") },
];

export function auditLogObjectFacet(extraOptions: readonly AuditObjectFacetOption[]) {
  return {
    type: "select",
    field: "aggregateType",
    label: i18nKey("audit.log.col.aggregateType"),
    options: [...BUNDLED_OBJECT_FACET_OPTIONS, ...extraOptions],
  } as const;
}

export const AUDIT_LOG_DETAIL_FIELD_LABELS = {
  type: i18nKey("audit.log.col.type"),
  createdAt: i18nKey("audit.log.col.when"),
  aggregateType: i18nKey("audit.log.col.aggregateType"),
  aggregateId: i18nKey("audit.log.col.aggregateId"),
  createdBy: i18nKey("audit.log.col.actor"),
  id: i18nKey("audit.log.detail.field.id"),
  recordEntityType: i18nKey("audit.log.detail.field.record"),
  reason: i18nKey("audit.log.detail.field.reason"),
  purgedFile: i18nKey("audit.log.detail.field.purgedFile"),
  payload: i18nKey("audit.log.detail.payload"),
  metadata: i18nKey("audit.log.detail.metadata"),
} as const;

export function auditLogDetailLayout(options: { readonly withTenant: boolean }): EditLayout {
  return {
    sections: [
      {
        fields: [
          { field: "type", renderer: EVENT_RENDERER },
          // Only a purged file carries these three.
          {
            field: "recordEntityType",
            renderer: RECORD_RENDERER,
            visible: { field: "recordEntityType", ne: null },
          },
          {
            field: "purgedFile",
            renderer: PURGED_FILE_RENDERER,
            visible: { field: "purgedFile", ne: null },
          },
          { field: "reason", visible: { field: "reason", ne: null } },
          { field: "createdAt", renderer: { format: "timestamp" } },
          ...(options.withTenant ? [{ field: "tenantId", ...TENANT_REFERENCE }] : []),
          { field: "aggregateType", renderer: OBJECT_RENDERER },
          "aggregateId",
          { field: "createdBy", ...ACTOR_REFERENCE },
          "id",
        ],
      },
      // No section `title` here (label-dedup fix): each section
      // holds exactly one field, so a title would repeat the field's own
      // label (rendered by RenderField as the Field's heading) verbatim.
      { fields: [{ field: "payload", renderer: { format: "json" } }] },
      { fields: [{ field: "metadata", renderer: { format: "json" } }] },
    ],
  };
}

// The token list belongs to personal-access-tokens, which audit must not import; without it the action
// is left out of the client schema.
const TOKEN_MANAGE_ROW_ACTION: NonNullable<ProjectionListScreenDefinition["rowActions"]>[number] = {
  kind: "navigate",
  id: "manage",
  label: i18nKey("audit.token.manage"),
  // An icon button (the label is its tooltip and aria-label): a text link in every row takes the width of "Count".
  display: "icon",
  icon: "key",
  screen: "personal-access-tokens:screen:api-tokens-admin",
  optional: true,
  filter: { field: "id", valueField: "tokenId", labelField: "token" },
};

// Which token read what: one row per call or refused call, newest first.
export const tokenAccessScreen: ProjectionListScreenDefinition = {
  id: TOKEN_ACCESS_SCREEN_ID,
  type: "projectionList",
  query: AuditQueries.tokenAccess,
  rowActions: [TOKEN_MANAGE_ROW_ACTION],
  description: i18nKey("audit.token.description"),
  columns: [
    {
      field: "occurredAt",
      label: i18nKey("audit.log.col.when"),
      sortable: false,
      // Seconds: the proof that nothing got through after a revoke is told apart by them.
      renderer: { format: "timestamp", dateStyle: "short", timeStyle: "medium" },
    },
    { field: "token", label: i18nKey("audit.token.col.token"), sortable: false },
    {
      field: "userId",
      label: i18nKey("audit.token.col.owner"),
      sortable: false,
      hideOnNarrow: true,
      ...ACTOR_REFERENCE,
    },
    {
      field: "tool",
      label: i18nKey("audit.token.col.tool"),
      sortable: false,
      emptyPlaceholder: "—",
      cardLabel: true,
      narrowInline: true,
    },
    {
      field: "rowCount",
      label: i18nKey("audit.token.col.rows"),
      sortable: false,
      cardLabel: true,
      narrowInline: true,
      emptyPlaceholder: i18nKey("audit.token.rows.none"),
    },
    {
      field: "outcome",
      label: i18nKey("audit.token.col.outcome"),
      sortable: false,
      cardBadge: true,
      renderer: { format: "enumOption", keyPrefix: "audit.token.outcome." },
    },
    {
      field: "reason",
      label: i18nKey("audit.token.col.reason"),
      sortable: false,
      // Wraps instead of ending in "…", so every column fits without scrolling.
      multiline: true,
      cardLabel: true,
      narrowInline: true,
      renderer: { format: "enumOption", keyPrefix: "audit.token.reason." },
    },
    {
      field: "refusals",
      label: i18nKey("audit.token.col.refusals"),
      sortable: false,
      cardLabel: true,
      narrowInline: true,
    },
  ],
  facets: [
    AUDIT_LOG_DATE_RANGE_FACET_OCCURRED,
    // Set by the "Log" row action of the token list and by the alert; shown as a removable chip.
    { type: "param", field: "tokenId", label: i18nKey("audit.token.col.token") },
    {
      type: "select",
      field: "outcome",
      label: i18nKey("audit.token.col.outcome"),
      options: [
        { value: "ok", label: i18nKey("audit.token.outcome.ok") },
        { value: "error", label: i18nKey("audit.token.outcome.error") },
        { value: "rejected", label: i18nKey("audit.token.outcome.rejected") },
      ],
    },
    {
      type: "select",
      field: "reason",
      label: i18nKey("audit.token.col.reason"),
      options: TOKEN_REJECTION_REASONS.map((reason) => ({
        value: reason,
        label: i18nKey(`audit.token.reason.${reason}`),
      })),
    },
  ],
  pagination: "infinite",
  // Finds a token by the name or prefix shown in the "Token" column.
  searchable: true,
  searchPlaceholder: i18nKey("audit.token.search"),
  defaultSort: { field: "occurredAt", dir: "desc" },
  emptyState: {
    title: i18nKey("audit.token.empty.title"),
    description: i18nKey("audit.token.empty.hint"),
  },
  access: { roles: access.admin },
};
