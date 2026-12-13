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
  AuditQueries,
  INCLUDE_TECHNICAL_FILTER,
  TOKEN_ACCESS_SCREEN_ID,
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
  payload: i18nKey("audit.log.detail.payload"),
  metadata: i18nKey("audit.log.detail.metadata"),
} as const;

export function auditLogDetailLayout(options: { readonly withTenant: boolean }): EditLayout {
  return {
    sections: [
      {
        fields: [
          { field: "type", renderer: EVENT_RENDERER },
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

// Which token read what: one row per call or refused call, newest first.
export const tokenAccessScreen: ProjectionListScreenDefinition = {
  id: TOKEN_ACCESS_SCREEN_ID,
  type: "projectionList",
  query: AuditQueries.tokenAccess,
  description: i18nKey("audit.token.description"),
  columns: [
    {
      field: "occurredAt",
      label: i18nKey("audit.log.col.when"),
      sortable: false,
      renderer: { format: "timestamp" },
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
      narrowInline: true,
      emptyPlaceholder: "—",
    },
    {
      field: "rowCount",
      label: i18nKey("audit.token.col.rows"),
      sortable: false,
      narrowInline: true,
      emptyPlaceholder: "—",
    },
    {
      field: "outcome",
      label: i18nKey("audit.token.col.outcome"),
      sortable: false,
      renderer: { format: "enumOption", keyPrefix: "audit.token.outcome." },
    },
    {
      field: "reason",
      label: i18nKey("audit.token.col.reason"),
      sortable: false,
      hideOnNarrow: true,
      emptyPlaceholder: "—",
      renderer: { format: "enumOption", keyPrefix: "audit.token.reason." },
    },
  ],
  facets: [
    AUDIT_LOG_DATE_RANGE_FACET_OCCURRED,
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
