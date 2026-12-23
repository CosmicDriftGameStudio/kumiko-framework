import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type { EditRelatedListSection } from "@cosmicdrift/kumiko-types/screen";
import { compareByCodepoint } from "../../utils/compare.ts";
import { resolveEntityBehindListQuery } from "../entity-list-searchability.ts";
import { findEntity } from "../find-entity.ts";
import { isEditLayoutScreen } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { LIST_QUERY_RULES } from "./list-query-rules.ts";
import { validateListTableAggregateQuery } from "./list-table-aggregate-query.ts";
import { screenPlace } from "./place.ts";
import { buildQueryHandlerMap, schemaAccepts } from "./projection-list-screens.ts";

function validateRelatedListSearchable(
  prefix: string,
  section: EditRelatedListSection,
  schema: QueryHandlerDef["schema"] | undefined,
): void {
  // skip: not searchable, or the schema already accepts search — nothing to reject.
  if (section.searchable !== true || schemaAccepts(schema, "search")) return;
  throw bootRuleError(LIST_QUERY_RULES.searchableWithoutSearchParam, {
    message: `${prefix}: searchable: true but query "${section.query}" has no "search" parameter in its Zod schema. Add a "search" field to the query schema or remove searchable: true.`,
  });
}

function validateRelatedListFacets(
  prefix: string,
  section: EditRelatedListSection,
  schema: QueryHandlerDef["schema"] | undefined,
): void {
  // skip: no facets declared, or the schema already accepts filters — nothing to reject.
  if (!section.facets?.length || schemaAccepts(schema, "filters")) return;
  throw bootRuleError(LIST_QUERY_RULES.facetsWithoutFiltersParam, {
    message: `${prefix}: declares facets but query "${section.query}" has no "filters" parameter in its Zod schema — add filters: z.array(z.object({ field: z.string(), op: z.literal("in"), value: z.unknown() })).optional() (or reuse entityListSchema's shape) to the handler's schema.`,
  });
}

function validateRelatedListCount(
  prefix: string,
  section: EditRelatedListSection,
  layoutMode: string | undefined,
  schema: QueryHandlerDef["schema"] | undefined,
): void {
  // skip: no count badge declared — nothing to reject.
  if (section.count !== true) return;
  if (layoutMode !== "tabs") {
    throw bootRuleError(LIST_QUERY_RULES.countNeedsTabsLayout, {
      message: `${prefix}: count: true only renders in a layout with mode "tabs".`,
    });
  }
  if (section.countField !== undefined) {
    throw bootRuleError(LIST_QUERY_RULES.countAndCountField, {
      message: `${prefix}: declares both count and countField — pick one badge source.`,
    });
  }
  for (const key of ["totalCount", "limit"]) {
    if (schemaAccepts(schema, key)) continue;
    throw bootRuleError(LIST_QUERY_RULES.countParamMissing, {
      message: `${prefix}: count: true needs query "${section.query}" to accept "${key}" in its Zod schema (the badge asks for limit: 1, totalCount: true).`,
    });
  }
}

// parentFilter lets a relatedList reuse the
// generic `<entity>:list` query instead of a bespoke child-rows handler —
// same 422 footgun as facets/filter above, plus its own mutual-exclusivity
// and field-existence checks.
function validateRelatedListParentFilter(
  prefix: string,
  section: EditRelatedListSection,
  handler: QueryHandlerDef | undefined,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
): void {
  const schema = handler?.schema;
  // skip: no parentFilter declared — nothing to reject.
  if (section.parentFilter === undefined) return;
  if (section.parentParam !== undefined) {
    throw bootRuleError(LIST_QUERY_RULES.parentFilterAndParentParam, {
      message:
        `${prefix}: declares both parentFilter and parentParam — parentFilter replaces the implicit ` +
        `{ [parentParam]: parentId } payload key with a server-side "filter" clause, so the two can't ` +
        `be combined. Remove parentParam or drop parentFilter.`,
    });
  }
  if (!schemaAccepts(schema, "filter")) {
    throw bootRuleError(LIST_QUERY_RULES.parentFilterParamMissing, {
      message:
        `${prefix}: declares parentFilter but query "${section.query}" has no "filter" parameter in its ` +
        `Zod schema — add filter: z.object({ field: z.string(), op: z.enum(["eq","ne","lt","gt","lte","gte","in"]), ` +
        `value: z.unknown() }).optional() (or reuse entityListSchema's shape) to the handler's schema.`,
    });
  }
  const entity = resolveEntityBehindListQuery(section.query, handler, (name) =>
    findEntity(featureMap, name),
  );
  if (entity !== undefined && entity.fields[section.parentFilter.field] === undefined) {
    throw bootRuleError(LIST_QUERY_RULES.parentFilterFieldUnknown, {
      message:
        `${prefix}: parentFilter.field "${section.parentFilter.field}" is not a declared field on the ` +
        `entity behind query "${section.query}". Known fields: ${Object.keys(entity.fields)
          .sort(compareByCodepoint)
          .join(", ")}.`,
    });
  }
}

// relatedList sections declare search/facets the same way a projectionList
// screen does, and hit the same 422 footgun: definePagedQueryHandler doesn't
// auto-merge params into the handler's own Zod schema, so an
// undeclared param would fail every query instead of failing at boot.
// Reachable on projectionDetail only (screens.ts rejects relatedList
// elsewhere), but the layout walk stays uniform so lifting that restriction
// doesn't quietly skip these checks.
export function validateRelatedListSectionQueries(features: readonly FeatureDefinition[]): void {
  const queryHandlers = buildQueryHandlerMap(features);
  const featureMap = new Map(features.map((f) => [f.name, f] as const));
  const validateSectionQuery = (prefix: string, section: EditRelatedListSection): void => {
    const handler = queryHandlers.get(section.query);
    const schema = handler?.schema;
    validateRelatedListSearchable(prefix, section, schema);
    validateRelatedListFacets(prefix, section, schema);
    validateRelatedListParentFilter(prefix, section, handler, featureMap);
    validateListTableAggregateQuery({ prefix, ...section, handler, featureMap });
  };
  for (const feature of features) {
    for (const screen of Object.values(feature.screens)) {
      if (screen.type === "entityList" && screen.expandableRow !== undefined) {
        validateSectionQuery(
          `${screenPlace(feature.name, screen.id)} (entityList) expandableRow "${screen.expandableRow.title}"`,
          screen.expandableRow,
        );
      }
      if (!isEditLayoutScreen(screen)) continue;
      for (const section of screen.layout.sections) {
        if (section.kind !== "relatedList") continue;
        const sectionPrefix = `${screenPlace(feature.name, screen.id)} (${screen.type}) relatedList section "${section.title}"`;
        validateSectionQuery(sectionPrefix, section);
        validateRelatedListCount(
          sectionPrefix,
          section,
          screen.layout.mode,
          queryHandlers.get(section.query)?.schema,
        );
      }
    }
  }
}
