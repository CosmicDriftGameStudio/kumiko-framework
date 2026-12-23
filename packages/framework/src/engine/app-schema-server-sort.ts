import { isSqlDerivedField } from "@cosmicdrift/kumiko-types/fields";
import type {
  EditLayout,
  EditRelatedListSection,
  EntityListExpandableRow,
} from "@cosmicdrift/kumiko-types/screen";
import { isListSortAllowed, isSensitiveLabelField } from "../db/entity-field-encryption.ts";
import type { EntityDefinition } from "../ui-types/index.ts";
import { LIST_ROW_META_COLUMNS } from "../ui-types/list-row-meta.ts";
import { getZodObjectShape, getZodStringLiterals } from "./boot-validator/zod-shape.ts";
import { resolveEntityBehindListQuery } from "./entity-list-searchability.ts";
import { parseRefTargetEntityName } from "./parse-ref-target.ts";
import { normalizeListColumn } from "./screen-helpers.ts";
import type { Registry } from "./types/feature.ts";

const CREATION_ORDER_FIELD = "insertedAt";

export function withRelatedListServerSort(layout: EditLayout, registry: Registry): EditLayout {
  return {
    ...layout,
    sections: layout.sections.map((section) =>
      section.kind === "relatedList" ? withServerSortFields(section, registry) : section,
    ),
  };
}

export function withServerSortFields(
  s: EditRelatedListSection,
  r: Registry,
): EditRelatedListSection;
export function withServerSortFields(
  s: EntityListExpandableRow,
  r: Registry,
): EntityListExpandableRow;
export function withServerSortFields(
  section: EditRelatedListSection | EntityListExpandableRow,
  registry: Registry,
): EditRelatedListSection | EntityListExpandableRow {
  const { serverSortFields: _authored, ...authored } = section;
  const derived = deriveServerSortFields(section, registry);
  return derived === undefined ? authored : { ...authored, serverSortFields: derived };
}

// Same gate as projectionList.sortable (a `sort` param), narrowed to the fields
// the query really orders by, so a section never hands a sort to a query that
// would answer in id order.
function deriveServerSortFields(
  section: EditRelatedListSection | EntityListExpandableRow,
  registry: Registry,
): readonly string[] | undefined {
  const { query, columns } = section;
  const handler = registry.getQueryHandler(query);
  const shape = getZodObjectShape(handler?.schema);
  if (shape === undefined || !("sort" in shape)) return undefined;
  const sortableColumns = columns
    .map(normalizeListColumn)
    .filter((column) => column.sortable === true)
    .map((column) => column.field);
  const candidates = [...new Set([...sortableColumns, CREATION_ORDER_FIELD])];
  const entity = resolveEntityBehindListQuery(query, handler, (name) => registry.getEntity(name));
  if (entity !== undefined) {
    return candidates.filter((field) => isEntityListSortField(entity, field, registry));
  }
  const literals = getZodStringLiterals(shape["sort"]);
  if (literals !== undefined) return candidates.filter((field) => literals.includes(field));
  // An open string sort is trusted like projectionList trusts it; creation order is not assumed.
  // A reference still needs a label sort, else the header would promise an order by uuid.
  const sectionEntity =
    section.entity !== undefined
      ? registry.getEntity(parseRefTargetEntityName(section.entity))
      : undefined;
  return sortableColumns.filter(
    (field) =>
      sectionEntity?.fields[field]?.type !== "reference" ||
      isEntityListSortField(sectionEntity, field, registry),
  );
}

// Mirrors resolveListSort: every field it would silently drop to id order is left out.
function isEntityListSortField(
  entity: EntityDefinition,
  field: string,
  registry: Registry,
): boolean {
  const derived = entity.derivedFields?.[field];
  if (derived !== undefined) return isSqlDerivedField(derived) && derived.sortable === true;
  if (Object.hasOwn(LIST_ROW_META_COLUMNS, field)) return true;
  const def = entity.fields[field];
  // A locatedTimestamp has no column of its own name, only <name>Utc and <name>Tz.
  if (def === undefined || def.type === "locatedTimestamp") return false;
  if (!isListSortAllowed(entity, field)) return false;
  // The schema is shared by every role; a field read rule lets the server drop
  // the sort for some caller or row scope, which only the client fallback survives.
  if (def.access?.read !== undefined) return false;
  if (def.type !== "reference") return true;
  if (def.sortable !== true || def.labelField === undefined) return false;
  const target = registry.getEntity(parseRefTargetEntityName(def.entity));
  const label = target?.fields[def.labelField];
  if (target === undefined || label === undefined) return false;
  return label.access?.read === undefined && !isSensitiveLabelField(target, def.labelField);
}
