import { REFERENCE_LOOKUP_SOURCES } from "../../ui-types/list-row-meta.ts";
import { compareByCodepoint } from "../../utils/compare.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import { qualifyEntityName } from "../qualified-name.ts";
import { normalizeListColumn } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import type { ListColumnSpec, ListFacetSpec } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertNotDispatchOnlyQuery } from "./query-refs.ts";
import { LIST_SCREEN_RULES } from "./screens-lists-rules.ts";
import { assertRefTargetRegistered } from "./screens-nav-targets.ts";

type FacetedList = {
  readonly prefix: string;
  readonly columns: readonly ListColumnSpec[];
  readonly featureName: string;
  readonly featureMap: ReadonlyMap<string, FeatureDefinition>;
  readonly hasRecord: boolean;
};

// Facets — unlike filter, a field inventory IS available here: the
// declared columns. A facet on a field with no column is almost always a
// typo (the user never sees the field anywhere), so this is hard-checked.
//
// `type: "reference"` is exempt from the same-name-column rule: it filters
// by an id field (e.g. "propertyId") but displays a different,
// human-readable column (e.g. "propertyLabel"). Its mandatory, resolved
// `entity` is what catches the typo there.
export function validateListFacets(list: FacetedList, facets: readonly ListFacetSpec[]): void {
  const columnFieldNames = new Set(list.columns.map((col) => normalizeListColumn(col).field));
  const seenFacetFields = new Set<string>();
  for (const facet of facets) {
    validateListFacet(list, facet, { columnFieldNames, seenFacetFields });
    seenFacetFields.add(facet.field);
  }
}

function validateListFacet(
  list: FacetedList,
  facet: ListFacetSpec,
  fields: {
    readonly columnFieldNames: ReadonlySet<string>;
    readonly seenFacetFields: ReadonlySet<string>;
  },
): void {
  const { prefix } = list;
  const { columnFieldNames, seenFacetFields } = fields;
  if (!list.hasRecord && facet.type === "select" && facet.optionTonesField !== undefined) {
    throw bootRuleError(LIST_SCREEN_RULES.facetOptionTonesWithoutRecord, {
      message: `${prefix} facet "${facet.field}" sets optionTonesField, but this list has no enclosing record to read it from. Remove optionTonesField.`,
    });
  }
  if (seenFacetFields.has(facet.field)) {
    throw bootRuleError(LIST_SCREEN_RULES.facetDuplicate, {
      message: `${prefix} declares facet "${facet.field}" more than once. Declare each facet field once.`,
    });
  }
  // A param facet names a query parameter, not a column; the query schema is checked in projection-list-screens.
  const filtersOwnColumn = facet.type !== "reference" && facet.type !== "param";
  if (filtersOwnColumn && !columnFieldNames.has(facet.field)) {
    throw bootRuleError(LIST_SCREEN_RULES.facetUnknownColumn, {
      message:
        `${prefix} facet references field "${facet.field}" which is not a declared column. ` +
        `Known columns: ${[...columnFieldNames].sort(compareByCodepoint).join(", ")}`,
    });
  }
  if (facet.type === "select" && facet.options.length === 0) {
    throw bootRuleError(LIST_SCREEN_RULES.facetSelectNoOptions, {
      message:
        `${prefix} facet "${facet.field}" (type "select") has an empty options list — ` +
        `declare at least one option.`,
    });
  }
  if (facet.type === "reference") validateReferenceFacet(list, facet.field, facet.entity);
}

function validateReferenceFacet(list: FacetedList, field: string, entity: string): void {
  const { prefix, featureName, featureMap } = list;
  const subject = `facet "${field}" (type "reference")`;
  assertRefTargetRegistered(prefix, subject, entity, featureName, featureMap);
  // The facet's options are loaded at render time by dispatching the target's
  // list query (renderer useReferenceLookup, incl. its REFERENCE_LOOKUP_SOURCES
  // override); a missing or unregistered handler is swallowed there and leaves
  // a permanently empty dropdown, so it has to fail at boot instead.
  const target = parseRefTarget(entity, featureName);
  const override = REFERENCE_LOOKUP_SOURCES[`${target.featureName}:${target.entityName}`];
  const expectedQn =
    override?.queryQn ??
    qualifyEntityName(target.featureName, "query", `${target.entityName}:list`);
  for (const feature of featureMap.values()) {
    for (const [handlerName, handler] of Object.entries(feature.queryHandlers ?? {})) {
      // skip: another handler
      if (qualifyEntityName(feature.name, "query", handlerName) !== expectedQn) continue;
      assertNotDispatchOnlyQuery(handler, expectedQn, () => `${prefix} ${subject} options`);
      return;
    }
  }
  throw bootRuleError(LIST_SCREEN_RULES.facetQueryUnregistered, {
    message:
      `${prefix} ${subject} loads its options from query "${expectedQn}", which is not a registered ` +
      `query handler — register the entity's list handler (defineEntityListHandler) or the facet renders an empty dropdown.`,
  });
}
