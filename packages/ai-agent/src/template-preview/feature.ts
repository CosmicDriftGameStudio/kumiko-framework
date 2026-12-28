// kumiko-feature-version: 1

import {
  mapRecordToVariables,
  TemplateResolverQueries,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import {
  defineFeature,
  type FeatureDefinition,
  type HandlerContext,
  type NotificationRecordMapping,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, ValidationError } from "@cosmicdrift/kumiko-framework/errors";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { asHttpJsonValue } from "../http-json-value.ts";
import { isRecordWithId } from "../record.ts";
import {
  detailQnForEntityName,
  listQnForEntityName,
  personalFieldsOf,
  referenceLabelFromRecord,
  withoutKeys,
} from "../reference-label-lookup.ts";
import {
  TEMPLATE_PREVIEW_KINDS,
  TEMPLATE_PREVIEW_RECORD_LIMIT,
  TEMPLATE_PREVIEW_SEARCH_MAX_LENGTH,
  TEMPLATE_RECORD_PREVIEW_FEATURE_NAME,
  type TemplateRecordOption,
  type TemplateRecordsResult,
  UNMAPPED_TEMPLATE_ERROR_KEY,
} from "./constants.ts";
import { TEMPLATE_RECORD_PREVIEW_I18N } from "./i18n.ts";

const MAX_LABEL_FIELDS = 3;
const MAX_LIST_LIMIT = 200;
const ADMIN_ACCESS = { roles: ["TenantAdmin", "SystemAdmin"] } as const;

const templateSlugSchema = z.string().min(1).max(200);
const localeSchema = z.string().min(2).max(8);

function recordMappingOf(ctx: HandlerContext, slug: string): NotificationRecordMapping | undefined {
  return ctx.registry.getAllNotifications().get(slug)?.record;
}

function topLevelRootsOf(mapping: NotificationRecordMapping): readonly string[] {
  const roots = Object.values(mapping.map).map((path) => path.split(".")[0] ?? path);
  return [...new Set(roots)];
}

function labelFieldsOf(ctx: HandlerContext, mapping: NotificationRecordMapping): readonly string[] {
  const entity = ctx.registry.getEntity(mapping.entity);
  const personal = personalFieldsOf(entity);
  // A select value is a raw option key ("open"), not text a person would recognise a record by.
  const isOptionField = (root: string): boolean => {
    const type = entity?.fields[root]?.type;
    return type === "select" || type === "multiSelect";
  };
  return topLevelRootsOf(mapping)
    .filter((root) => !personal.has(root) && !isOptionField(root))
    .slice(0, MAX_LABEL_FIELDS);
}

function rowsOf(result: unknown): readonly unknown[] {
  if (typeof result !== "object" || result === null || !("rows" in result)) return [];
  return Array.isArray(result.rows) ? result.rows : [];
}

async function listRecordOptions(
  ctx: HandlerContext,
  user: SessionUser,
  listQn: string,
  mapping: NotificationRecordMapping,
  search: string | undefined,
): Promise<readonly TemplateRecordOption[]> {
  const searchText = search?.trim().toLowerCase() ?? "";
  // The entity list's own `search` needs a wired search adapter and an index; a picker over the newest rows
  // filters the labels the user sees instead.
  const result = await ctx.dispatch.queryAs(user, listQn, {
    limit: searchText.length > 0 ? MAX_LIST_LIMIT : TEMPLATE_PREVIEW_RECORD_LIMIT,
    sort: "createdAt",
    sortDirection: "desc",
  });
  const fields = labelFieldsOf(ctx, mapping);
  const personal = personalFieldsOf(ctx.registry.getEntity(mapping.entity));
  return rowsOf(result)
    .filter(isRecordWithId)
    .map((row) => ({
      id: row.id,
      label: referenceLabelFromRecord(withoutKeys(row, personal), fields) ?? row.id,
    }))
    .filter((option) => option.label.toLowerCase().includes(searchText))
    .slice(0, TEMPLATE_PREVIEW_RECORD_LIMIT);
}

// Variables travel on as plain JSON, the way the preview query receives them over HTTP: an in-process row
// carries Date objects the variable schema does not accept.
const plainVariablesSchema = z.record(z.string(), z.unknown());

function jsonVariablesOf(variables: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return plainVariablesSchema.parse(asHttpJsonValue(variables));
}

async function recordVariablesOf(
  ctx: HandlerContext,
  user: SessionUser,
  slug: string,
  recordId: string,
) {
  const mapping = recordMappingOf(ctx, slug);
  if (mapping === undefined) {
    throw new ValidationError({
      fields: [
        {
          path: "slug",
          code: "template_without_record_mapping",
          i18nKey: UNMAPPED_TEMPLATE_ERROR_KEY,
        },
      ],
    });
  }
  const detail = detailQnForEntityName(ctx.registry, mapping.entity);
  if (detail === undefined) throw new NotFoundError(mapping.entity, recordId);
  const row = await ctx.dispatch.queryAs(user, detail.detailQn, { id: recordId });
  if (!isPlainObject(row) || row["id"] !== recordId) {
    throw new NotFoundError(mapping.entity, recordId);
  }
  return { mapping, variables: jsonVariablesOf(mapRecordToVariables(mapping, row)) };
}

export function createTemplateRecordPreviewFeature(): FeatureDefinition {
  return defineFeature(TEMPLATE_RECORD_PREVIEW_FEATURE_NAME, (r) => {
    r.describe(
      "Renders a mail or document template with the values of one real record instead of sample values. `records` lists the records of the entity a notification maps its variables to (`record` on the notification), `preview-record` maps one record to the template variables and renders it through template-resolver's own preview, so the preview and the real send share one render path. Both run as the caller: tenant scope and read access of the entity apply. Requires template-resolver; the editor's record picker comes from the `./template-preview/web` client plugin.",
    );
    r.uiHints({
      displayLabel: "Template preview with a real record",
      category: "ai",
      recommended: false,
    });
    r.requires({ features: ["template-resolver"] });
    r.translations({ keys: TEMPLATE_RECORD_PREVIEW_I18N });

    r.queryHandler({
      name: "records",
      schema: z.object({
        slug: templateSlugSchema,
        search: z.string().max(TEMPLATE_PREVIEW_SEARCH_MAX_LENGTH).optional(),
      }),
      access: ADMIN_ACCESS,
      description:
        "Lists up to 20 real records (id and name) of the data type a mail or document template is filled from, optionally narrowed by a search text (only the 200 newest records are searched); returns mapped false when the template has no data type assigned. Use it to find the id for preview-record.",
      handler: async (event, ctx): Promise<TemplateRecordsResult> => {
        const mapping = recordMappingOf(ctx, event.payload.slug);
        if (mapping === undefined) return { mapped: false };
        const listQn = listQnForEntityName(ctx.registry, mapping.entity);
        if (listQn === undefined) return { mapped: false };
        const records = await listRecordOptions(
          ctx,
          event.user,
          listQn,
          mapping,
          event.payload.search,
        );
        return { mapped: true, entity: mapping.entity, records };
      },
    });

    r.queryHandler({
      name: "record-variables",
      schema: z.object({ slug: templateSlugSchema, recordId: z.uuid() }),
      access: ADMIN_ACCESS,
      description:
        "Maps one real record of the data type a mail or document template is filled from to the template variables, without rendering anything. The editor's record picker uses it to fill its own preview; use preview-record to see the rendered result.",
      handler: async (event, ctx) => {
        const { mapping, variables } = await recordVariablesOf(
          ctx,
          event.user,
          event.payload.slug,
          event.payload.recordId,
        );
        return { entity: mapping.entity, variables };
      },
    });

    r.queryHandler({
      name: "preview-record",
      schema: z.object({
        slug: templateSlugSchema,
        kind: z.enum(TEMPLATE_PREVIEW_KINDS).default("mail"),
        locale: localeSchema,
        recordId: z.uuid(),
      }),
      access: ADMIN_ACCESS,
      description:
        "Renders a mail or document template with the values of one real record of the data type it is filled from (for example an invoice mail with the number, amount and due date of a real invoice) and returns the used values and the rendered subject, html and text, without saving or sending anything. Use records first to find the record id.",
      handler: async (event, ctx) => {
        const { slug, kind, locale, recordId } = event.payload;
        const { mapping, variables } = await recordVariablesOf(ctx, event.user, slug, recordId);
        const preview = await ctx.dispatch.queryAs(event.user, TemplateResolverQueries.preview, {
          slug,
          kind,
          locale,
          variables,
        });
        return { entity: mapping.entity, variables, preview };
      },
    });
  });
}
