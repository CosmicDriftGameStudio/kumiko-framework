// Audit query — reads the event-store's `events` table directly. The event-
// log IS the audit trail by construction: every entity write appends at least
// one event with createdBy (who), createdAt (when), tenantId (where),
// aggregateType + aggregateId (what), type (action), and payload (delta).
//
// No projection, no separate audit table. Queryable with the same filter
// surface any audit UI needs; tenant-isolated at the WHERE level so cross-
// tenant peeking is structurally impossible for non-SystemAdmin callers.
// A SystemAdmin can pass scope "system" to read the app-instance system events
// (e.g. app.started); list-all-tenants is the one other cross-tenant read.

import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { AUDIT_SCOPE_VALUES } from "../web/constants.ts";
import {
  AUDIT_DATE_RANGE_CHECK,
  actorFilterSchema,
  auditListPayloadShape,
  buildAuditWhere,
  createEntityNounKeyResolver,
  facetValuesOf,
  includesTechnicalEntries,
  listAuditEvents,
  objectFilterSchema,
  technicalEntriesFilterSchema,
} from "./audit-events.ts";
import { createAuditPayloadFilter } from "./audit-payload-visibility.ts";
import { resolveAuditScopeFilter } from "./resolve-audit-tenant.ts";

export const listQuery = defineQueryHandler({
  name: "list",
  description:
    'Lists the tenant\'s audit-trail events newest-first with cursor paging, filterable by aggregate type (one or several), aggregate id, event type, actor (one or several) and time range; use it to answer who changed what and when. A SystemAdmin can set scope "system" to read the app-instance system events (e.g. app.started) instead of the own tenant.',
  schema: z
    .object({
      ...auditListPayloadShape,
      scope: z.enum(AUDIT_SCOPE_VALUES).optional(),
      filters: z
        .array(z.union([technicalEntriesFilterSchema, actorFilterSchema, objectFilterSchema]))
        .max(3)
        .optional(),
    })
    .refine(AUDIT_DATE_RANGE_CHECK.isValid, AUDIT_DATE_RANGE_CHECK.params),
  access: { roles: access.admin },
  systemScope: true,
  handler: async (query, ctx) => {
    const p = query.payload;
    const scopeFilter = resolveAuditScopeFilter(query.user, p.scope);
    const direction = p.sortDirection ?? "desc";
    const where = buildAuditWhere(
      scopeFilter.tenantId,
      {
        ...p,
        aggregateType: scopeFilter.aggregateType ?? p.aggregateType,
        hiddenAggregateTypes: scopeFilter.hiddenAggregateTypes,
        includeTechnical: includesTechnicalEntries(p.filters),
        actorIds: facetValuesOf(p.filters, "createdBy"),
        aggregateTypes: facetValuesOf(p.filters, "aggregateType"),
      },
      direction,
    );
    const db = ctx.systemDb.assertTenantMatch(query.user.tenantId);
    return listAuditEvents(
      db,
      where,
      p,
      direction,
      createEntityNounKeyResolver(ctx.registry),
      createAuditPayloadFilter(ctx.registry, query.user),
      { registry: ctx.registry, tenantId: query.user.tenantId },
    );
  },
});
