import {
  access,
  createSystemConfig,
  defineFeature,
  type FeatureDefinition,
  i18nKey,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { accessLogTableMeta, pruneExpiredAccessLog } from "./access-log.ts";
import { escapeHatchUsedSchema } from "./escape-hatch-audit-sink.ts";
import { accessLogQuery } from "./handlers/access-log.query.ts";
import { detailsQuery } from "./handlers/details.query.ts";
import { detailsAllTenantsQuery } from "./handlers/details-all-tenants.query.ts";
import { createExportQuery, DEFAULT_AUDIT_EXPORT_MAX_ROWS } from "./handlers/export.query.ts";
import { listQuery } from "./handlers/list.query.ts";
import { listAllTenantsQuery } from "./handlers/list-all-tenants.query.ts";
import { tokenAccessQuery } from "./handlers/token-access.query.ts";
import { runEscapeHatchRetention } from "./run-escape-hatch-retention.ts";
import {
  AUDIT_LOG_ALL_TENANTS_COLUMNS,
  AUDIT_LOG_COLUMNS,
  AUDIT_LOG_DATE_RANGE_FACET,
  AUDIT_LOG_DETAIL_FIELD_LABELS,
  AUDIT_LOG_PERSON_FACET,
  AUDIT_LOG_TECHNICAL_FACET,
  AUDIT_LOG_TENANT_FACET,
  type AuditObjectFacetOption,
  auditLogDetailLayout,
  auditLogObjectFacet,
  tokenAccessScreen,
} from "./screens.ts";
import { notifyAdminsOfTokenAbuse, tokenAlertTemplate } from "./token-alerts.ts";
import {
  AUDIT_LOG_ALL_TENANTS_DETAIL_SCREEN_ID,
  AUDIT_LOG_ALL_TENANTS_NAV_ID,
  AUDIT_LOG_ALL_TENANTS_SCREEN_ID,
  AUDIT_LOG_DETAIL_SCREEN_ID,
  AUDIT_LOG_SCREEN_ID,
  AuditQueries,
  DEFAULT_ESCAPE_HATCH_RETENTION_DAYS,
  DEFAULT_MCP_ROW_BUDGET_PER_DAY,
} from "./web/constants.ts";
import { AUDIT_I18N } from "./web/i18n.ts";

const ONE_DAY_MINUTES = 24 * 60;

export type AuditFeatureOptions = {
  /** Object types (aggregateType + label key) the apps' own entities add to the Object facet of the audit screens. */
  readonly objectFacetOptions?: readonly AuditObjectFacetOption[];
  /** Largest CSV export in events (default 10 000); a bigger selection is refused so nothing is cut off silently. */
  readonly exportMaxRows?: number;
  /** Make the whole feature tier-gatable via the tier-engine. Use { default: false } for fail-closed
   *  gating (feature off, menu entries and screens hidden, until a tier grants it). Omit to keep audit always-on. */
  readonly toggleable?: { readonly default: boolean };
};

// Audit feature — exposes a filtered read over the framework's event log.
//
// Design: the event-store IS the audit trail for writes (every entity write
// produces an event with who/when/what/where/delta); the list queries read the
// existing `events` table, see handlers/list.query.ts for the filter surface.
// Read accesses land in the access log `store_access_log` (recordAccess), pruned per
// tenant after the compliance profile's auditLog.retention (minimal without compliance-profiles).
//
// Retention: `escapeHatchUse` events are pruned (daily job, config key
// `escapeHatchRetentionDays`). All other events stay as the source of truth
// for state; archive or compress policies are a separate concern.
export function createAuditFeature(options: AuditFeatureOptions = {}): FeatureDefinition {
  const objectFacet = auditLogObjectFacet(options.objectFacetOptions ?? []);
  return defineFeature(
    "audit",
    (r) => {
      r.describe(
        "Exposes the framework's event store as a paginated, filterable audit log via the `audit:query:list` handler (accessible to `Admin` and `SystemAdmin` roles). Write history comes from the event store: every entity write already records who, when, what entity, and the event payload with PII stripped. A SystemAdmin can pass `scope: \"system\"` to read the app-instance system events such as `app.started`, and reads the events of every tenant (system tenant excluded) through `audit:query:list-all-tenants` and the `audit-log-all-tenants` screen. Filter by `aggregateType`, `aggregateId`, `eventType`, `userId`, or time range. Also records `audit:event:escape-hatch-used` whenever a handler uses one of the framework's escape hatches (unsafeRaw, acknowledgeCrossTenant, db.global() writes, or a granted identity switch). Read accesses that need proof (e.g. a portal link opened) are recorded with `recordAccess(ctx, { subjectType, subjectId, action, details })` from `@cosmicdrift/kumiko-bundled-features/audit` into the `store_access_log` table outside the caller's transaction, readable by admins through `audit:query:access-log` and pruned per tenant after the compliance profile's audit-log retention (minimal profile without compliance-profiles) by the maintenance job `audit:job:access-log-retention`. Calls and refusals of personal access tokens are recorded with `recordTokenAccess` and `recordTokenRejection` (subject type `api-token`; argument names only, never values), `checkTokenRowBudget` enforces the daily row limit `mcpRowBudgetPerDay`, admins read them through `audit:query:token-access`, and the job `audit:job:token-alerts` notifies tenant admins of a token refused more than 20 times an hour. Pass { toggleable: { default: false } } to tier-gate the whole feature; MCP then refuses a tenant without audit.",
      );
      r.uiHints({
        displayLabel: "Audit Log",
        category: "compliance",
        recommended: false,
      });
      // Literal arguments, because the few-shot extractor reads only `{ default: true | false }`.
      if (options.toggleable?.default === true) r.toggleable({ default: true });
      if (options.toggleable?.default === false) r.toggleable({ default: false });
      r.translations({ keys: AUDIT_I18N });
      // The all-tenants queries read through ctx.systemDb.acknowledgeCrossTenant; the own-tenant
      // queries use assertTenantMatch on the same handle.
      r.systemScope();
      r.requires({ features: ["tenant", "user", "config"] });

      // Registered so ops tools/MSPs can discover the type — escape-hatch-audit-sink.ts appends it via the low-level event-store API.
      r.defineEvent("escape-hatch-used", escapeHatchUsedSchema, { piiFields: "none" });

      r.config({
        keys: {
          escapeHatchRetentionDays: createSystemConfig("number", {
            default: DEFAULT_ESCAPE_HATCH_RETENTION_DAYS,
            bounds: { min: 1 },
          }),
          // Rows one user may read over MCP per day in one tenant, summed over all of the user's tokens (tenant timezone); counted in a Redis key per user and tenant.
          mcpRowBudgetPerDay: createSystemConfig("number", {
            default: DEFAULT_MCP_ROW_BUDGET_PER_DAY,
            bounds: { min: 1 },
          }),
        },
      });

      r.job({
        name: "escape-hatch-retention",
        trigger: { maintenance: true },
        concurrency: "skip",
        // pruneEvents needs a transaction-capable connection, which only unsafeRaw() hands a job.
        escapeHatch: {
          reason: "prunes expired escapeHatchUse audit events through pruneEvents",
          grants: ["unsafeRaw"],
        },
        handler: async (_payload, ctx) => {
          if (!ctx.registry) {
            throw new Error(
              "escape-hatch-retention: ctx.registry required (JobContext incomplete)",
            );
          }
          await runEscapeHatchRetention({
            db: ctx.db.unsafeRawAllTenants(),
            registry: ctx.registry,
            configResolver: ctx.services.configResolver,
            userId: SYSTEM_USER_ID,
          });
        },
      });

      r.storeTable(accessLogTableMeta, { reason: "audit.access_log_append_only_with_retention" });
      r.job({
        name: "access-log-retention",
        trigger: { maintenance: true },
        perTenant: true,
        concurrency: "skip",
        handler: async (_payload, ctx) => {
          await pruneExpiredAccessLog({
            db: ctx.db,
            registry: ctx.registry,
            tenantId: ctx.systemUser.tenantId,
            now: ctx.tz.now(),
          });
        },
      });

      r.notification({
        name: "token-alert",
        catalog: {
          kind: "notice",
          category: "token-alerts",
          channels: { inApp: "on" },
          timeToLiveMinutes: ONE_DAY_MINUTES,
        },
        templates: {
          inApp: tokenAlertTemplate,
        },
      });
      r.job({
        name: "token-alerts",
        trigger: { cron: "*/10 * * * *" },
        // Reads the token list of the personal-access-tokens feature, an admin query.
        runAs: { roles: access.admin },
        perTenant: true,
        concurrency: "skip",
        handler: async (_payload, ctx) => {
          await notifyAdminsOfTokenAbuse(ctx);
        },
      });

      const queries = {
        accessLog: r.queryHandler(accessLogQuery),
        tokenAccess: r.queryHandler(tokenAccessQuery),
        list: r.queryHandler(listQuery),
        export: r.queryHandler(
          createExportQuery(options.exportMaxRows ?? DEFAULT_AUDIT_EXPORT_MAX_ROWS),
        ),
        details: r.queryHandler(detailsQuery),
        listAllTenants: r.queryHandler(listAllTenantsQuery),
        detailsAllTenants: r.queryHandler(detailsAllTenantsQuery),
      };

      r.screen({
        id: AUDIT_LOG_SCREEN_ID,
        type: "projectionList",
        query: AuditQueries.list,
        columns: AUDIT_LOG_COLUMNS,
        searchable: true,
        defaultSort: { field: "createdAt", dir: "desc" },
        facets: [
          AUDIT_LOG_DATE_RANGE_FACET,
          AUDIT_LOG_PERSON_FACET,
          objectFacet,
          AUDIT_LOG_TECHNICAL_FACET,
        ],
        rowActions: [
          {
            kind: "navigate",
            id: "details",
            label: i18nKey("audit.log.details"),
            screen: AUDIT_LOG_DETAIL_SCREEN_ID,
            entityId: "id",
            rowClick: true,
          },
        ],
        toolbarActions: [
          {
            kind: "exportCsv",
            id: "export",
            label: i18nKey("audit.log.export"),
            query: AuditQueries.export,
          },
        ],
        // The CSV toolbar action is this screen's export; drops the app-wide xlsx default.
        table: { export: undefined },
        pagination: "infinite",
        description: "audit.log.description",
        access: { roles: access.admin },
      });
      r.screen({
        id: AUDIT_LOG_DETAIL_SCREEN_ID,
        type: "projectionDetail",
        query: AuditQueries.details,
        idParam: "id",
        fieldLabels: AUDIT_LOG_DETAIL_FIELD_LABELS,
        layout: auditLogDetailLayout({ withTenant: false }),
        description: "audit.log.detail.subtitle",
        listScreenId: AUDIT_LOG_SCREEN_ID,
        access: { roles: access.admin },
      });
      r.screen({
        id: AUDIT_LOG_ALL_TENANTS_SCREEN_ID,
        type: "projectionList",
        query: AuditQueries.listAllTenants,
        columns: AUDIT_LOG_ALL_TENANTS_COLUMNS,
        defaultSort: { field: "createdAt", dir: "desc" },
        facets: [
          AUDIT_LOG_DATE_RANGE_FACET,
          AUDIT_LOG_TENANT_FACET,
          AUDIT_LOG_PERSON_FACET,
          objectFacet,
          AUDIT_LOG_TECHNICAL_FACET,
        ],
        rowActions: [
          {
            kind: "navigate",
            id: "details",
            label: i18nKey("audit.log.details"),
            screen: AUDIT_LOG_ALL_TENANTS_DETAIL_SCREEN_ID,
            entityId: "id",
            rowClick: true,
          },
        ],
        pagination: "infinite",
        description: "audit.log.allTenants.description",
        access: { roles: access.systemAdmin },
      });
      r.screen({
        id: AUDIT_LOG_ALL_TENANTS_DETAIL_SCREEN_ID,
        type: "projectionDetail",
        query: AuditQueries.detailsAllTenants,
        idParam: "id",
        fieldLabels: {
          ...AUDIT_LOG_DETAIL_FIELD_LABELS,
          tenantId: i18nKey("audit.log.col.tenant"),
        },
        layout: auditLogDetailLayout({ withTenant: true }),
        description: "audit.log.detail.subtitle",
        listScreenId: AUDIT_LOG_ALL_TENANTS_SCREEN_ID,
        access: { roles: access.systemAdmin },
      });
      r.screen(tokenAccessScreen);
      r.nav({
        id: "token-access",
        label: "audit:nav.tokenAccess",
        icon: "key",
        screen: "audit:screen:token-access",
        order: 32,
        adminArea: "tenant",
      });
      r.nav({
        id: "audit-log",
        label: "audit:nav.auditLog",
        icon: "file",
        screen: "audit:screen:audit-log",
        order: 30,
        adminArea: "tenant",
      });
      r.nav({
        id: AUDIT_LOG_ALL_TENANTS_NAV_ID,
        label: "audit:nav.auditLogAllTenants",
        icon: "file",
        screen: "audit:screen:audit-log-all-tenants",
        order: 31,
        adminArea: "platform",
      });

      return { queries };
    },
    // toggleable is part of the dedupe identity, so a copy with another gate fails instead of collapsing.
    (options.objectFacetOptions?.length ?? 0) === 0 && options.exportMaxRows === undefined
      ? { dedupeOptions: { toggleableDefault: options.toggleable?.default } }
      : undefined,
  );
}
