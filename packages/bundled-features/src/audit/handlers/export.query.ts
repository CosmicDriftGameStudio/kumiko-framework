// CSV export of the audit log's current selection. It takes the list's filter input and runs it
// through the same where-builder and scope rules, so the file holds exactly what the list shows.
// The payload is never part of the file: payload visibility stays decided by the details query.

import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import { formatCsv } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { resolveUserDisplayNames } from "../../user/index.ts";
import { recordAccess } from "../access-log.ts";
import { AUDIT_FEATURE, AUDIT_SCOPE_VALUES } from "../web/constants.ts";
import {
  AUDIT_DATE_RANGE_CHECK,
  actorFilterSchema,
  auditListPayloadShape,
  buildAuditWhere,
  facetValuesOf,
  includesTechnicalEntries,
  objectFilterSchema,
  technicalEntriesFilterSchema,
} from "./audit-events.ts";
import { resolveAuditScopeFilter } from "./resolve-audit-tenant.ts";

export const DEFAULT_AUDIT_EXPORT_MAX_ROWS = 10_000;
export const AUDIT_EXPORT_TOO_MANY_ROWS_KEY = "audit.log.export.tooManyRows";

const CSV_HEADER_KEYS = [
  "audit.log.col.when",
  "audit.log.col.type",
  "audit.log.col.aggregateType",
  "audit.log.col.aggregateId",
  "audit.log.col.actor",
] as const;

// Spreadsheet apps in these languages use the comma as decimal mark and expect ";" as separator.
const SEMICOLON_CSV_LANGUAGES: readonly string[] = ["de", "fr", "it", "es"];

// The cell carries the raw UTC timestamp, so the translated header says so.
const WHEN_COLUMN_UTC_SUFFIX = " (UTC)";

function csvDelimiterOf(locale: string): ";" | "," {
  const language = locale.split("-")[0] ?? "";
  return SEMICOLON_CSV_LANGUAGES.includes(language) ? ";" : ",";
}

type ExportRow = {
  type: string;
  aggregateType: string;
  aggregateId: string;
  createdAt: unknown;
  createdBy: string;
};

const exportPayloadShape = z
  .object(auditListPayloadShape)
  .omit({ cursor: true, before: true, limit: true, sort: true, sortDirection: true });

function dayOf(instantIso: string): string {
  return instantIso.slice(0, 10);
}

function exportFileName(from: string | undefined, to: string | undefined, today: string): string {
  if (from === undefined && to === undefined) return `audit-log-${today}.csv`;
  return `audit-log-${from === undefined ? "start" : dayOf(from)}-${to === undefined ? today : dayOf(to)}.csv`;
}

export function createExportQuery(maxRows: number) {
  return defineQueryHandler({
    name: "export",
    description:
      'Exports the audit-trail events of the caller\'s tenant that match the same filters as `audit:query:list` as CSV (time, event, object, object id, actor; never the payload) and returns `{ fileName, csv }`. Fails when more than the configured export limit of events match, so narrow the time range. A SystemAdmin can set scope "system" to export the app-instance system events.',
    schema: exportPayloadShape
      .extend({
        scope: z.enum(AUDIT_SCOPE_VALUES).optional(),
        filters: z
          .array(z.union([technicalEntriesFilterSchema, actorFilterSchema, objectFilterSchema]))
          .max(3)
          .optional(),
      })
      .refine(AUDIT_DATE_RANGE_CHECK.isValid, AUDIT_DATE_RANGE_CHECK.params),
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false },
    handler: async (query, ctx) => {
      const p = query.payload;
      const scopeFilter = resolveAuditScopeFilter(query.user, p.scope);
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
        "desc",
      );
      const db = ctx.systemDb.assertTenantMatch(query.user.tenantId);
      // One row over the cap proves the selection is too large without counting it.
      const rows = await selectMany<ExportRow>(db, eventsTable, where, {
        orderBy: [{ col: "id", direction: "desc" }],
        limit: maxRows + 1,
      });
      if (rows.length > maxRows) {
        throw new UnprocessableError(AUDIT_EXPORT_TOO_MANY_ROWS_KEY, {
          i18nKey: AUDIT_EXPORT_TOO_MANY_ROWS_KEY,
          details: { limit: maxRows },
        });
      }

      // System actors ("system", "anonymous") are no user ids; they stay as written.
      const userIds = [...new Set(rows.map((row) => row.createdBy))].filter(
        (id) => z.uuid().safeParse(id).success,
      );
      const actorNames = await resolveUserDisplayNames(db, userIds);
      const i18n = createI18n(ctx.registry, { defaultLocale: "en" });
      // The registry holds translations under the feature-qualified key.
      const header = CSV_HEADER_KEYS.map((key, index) => {
        const label = i18n.t(`${AUDIT_FEATURE}:${key}`, ctx.locale);
        return index === 0 ? `${label}${WHEN_COLUMN_UTC_SUFFIX}` : label;
      });
      const csv = formatCsv(
        [
          header,
          ...rows.map((row) => [
            String(row.createdAt),
            row.type,
            row.aggregateType,
            row.aggregateId,
            actorNames.get(row.createdBy) ?? row.createdBy,
          ]),
        ],
        { delimiter: csvDelimiterOf(ctx.locale) },
      );
      await recordAccess(ctx, {
        subjectType: "audit-log",
        subjectId: query.user.tenantId,
        action: "export",
        details: {
          rows: rows.length,
          ...(p.from !== undefined && { from: p.from }),
          ...(p.to !== undefined && { to: p.to }),
        },
      });
      return {
        fileName: exportFileName(p.from, p.to, dayOf(ctx.tz.now().toString())),
        csv,
      };
    },
  });
}
