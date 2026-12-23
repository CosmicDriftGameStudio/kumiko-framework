import type {
  EntityDefinition,
  EntityListScreenDefinition,
  RelatedListRowTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  evalFieldCondition,
  normalizeListColumn,
  parseRefTarget,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { useMemo } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { type SynthesizedField, valueTypeField } from "../app/projection-list-shim.ts";
import type { EditRelatedListSectionViewModel, ListRowViewModel } from "../headless/index.ts";
import type { DataTableProps } from "../primitives.tsx";

type SortableCapableField = Extract<SynthesizedField, { readonly sortable?: boolean }>;

// Keyed on the type, not on key presence: most factories omit `sortable`
// from the definition, so `"sortable" in field` would drop the column flag.
const NON_SORTABLE_FIELD_TYPES: ReadonlySet<SynthesizedField["type"]> = new Set([
  "longText",
  "multiSelect",
  "embedded",
  "jsonb",
  "tz",
  "file",
  "image",
  "files",
  "images",
]);

function isSortableCapable(field: SynthesizedField): field is SortableCapableField {
  return !NON_SORTABLE_FIELD_TYPES.has(field.type);
}

const RELATED_LIST_PSEUDO_ENTITY = "__related-list__";

function withSortable(field: SynthesizedField, sortable: boolean): SynthesizedField {
  return isSortableCapable(field) ? Object.assign({}, field, { sortable }) : field;
}

// Minimal EntityDefinition from the section's own columns — same shape as
// projection-list-shim's synthesizeProjectionEntity, but sortable is read
// per-column (ListColumnSpec.sortable) instead of screen-wide, since a
// relatedList section has no single Zod schema to derive it from. With a
// declared `entity`, a column naming one of its fields takes that field's
// definition, so RenderList formats it exactly like an entityList column;
// only `sortable` stays per-column. A reference the query cannot order by its
// label never sorts: the client would only have its uuid to compare.
function synthesizeRelatedListEntity(
  columns: EditRelatedListSectionViewModel["columns"],
  sourceEntity: EntityDefinition | undefined,
  serverSortFields: readonly string[],
): Pick<EntityDefinition, "fields" | "derivedFields"> {
  const fields: Record<string, SynthesizedField> = {};
  for (const col of columns) {
    const normalized = normalizeListColumn(col);
    const sourceField = sourceEntity?.fields[normalized.field];
    const sortable =
      normalized.sortable === true &&
      (sourceField?.type !== "reference" || serverSortFields.includes(normalized.field));
    fields[normalized.field] =
      sourceField === undefined
        ? valueTypeField(normalized.valueType, sortable)
        : withSortable(sourceField, sortable);
  }
  return {
    fields,
    ...(sourceEntity?.derivedFields !== undefined && { derivedFields: sourceEntity.derivedFields }),
  };
}

type RowToneRules = RelatedListRowTone | readonly RelatedListRowTone[];

function matchingRowToneRule(
  rules: RowToneRules,
  row: ListRowViewModel,
): RelatedListRowTone | undefined {
  return [rules].flat().find((rule) => evalFieldCondition(rule, { ...row.values }));
}

function buildRowTone(rules: RowToneRules | undefined): DataTableProps["rowTone"] {
  if (rules === undefined) return undefined;
  return (row) => matchingRowToneRule(rules, row)?.tone;
}

function buildRowFill(rules: RowToneRules | undefined): DataTableProps["rowFill"] {
  if (rules === undefined || ![rules].flat().some((rule) => rule.fill === true)) return undefined;
  return (row) => matchingRowToneRule(rules, row)?.fill === true;
}

function buildRowStruck(
  rule: EditRelatedListSectionViewModel["struckWhen"],
): DataTableProps["rowStruck"] {
  if (rule === undefined) return undefined;
  return (row) => evalFieldCondition(rule, { ...row.values });
}

export function useRelatedListRowLook(section: EditRelatedListSectionViewModel) {
  const rowTone = useMemo(() => buildRowTone(section.rowTone), [section.rowTone]);
  const rowStruck = useMemo(() => buildRowStruck(section.struckWhen), [section.struckWhen]);
  const rowFill = useMemo(() => buildRowFill(section.rowTone), [section.rowTone]);
  return { rowTone, rowStruck, rowFill };
}

// RenderList derives header and option-label keys from (featureName, screen.entity), so a declared
// entity also supplies both; they derive from it only when it resolves.
export function useRelatedListTable(section: EditRelatedListSectionViewModel, featureName: string) {
  const appFeatures = useAppFeatures();
  const target = useMemo(
    () => (section.entity !== undefined ? parseRefTarget(section.entity, featureName) : undefined),
    [section.entity, featureName],
  );
  const sourceEntity =
    target !== undefined
      ? appFeatures.find((f) => f.featureName === target.featureName)?.entities[target.entityName]
      : undefined;
  const resolved = sourceEntity !== undefined ? target : undefined;
  const listEntityName = resolved?.entityName;
  const entity = useMemo(
    () =>
      synthesizeRelatedListEntity(section.columns, sourceEntity, section.serverSortFields ?? []),
    [section.columns, sourceEntity, section.serverSortFields],
  );
  const listScreen = useMemo(
    (): EntityListScreenDefinition => ({
      // Empty id → RenderList's own toolbarTitle resolves to "" (its
      // `screen:${id}.title` lookup misses and falls back to `id`) — this
      // component renders the visible heading itself via `Section`,
      // so RenderList's toolbar carries none.
      id: "",
      type: "entityList",
      entity: listEntityName ?? RELATED_LIST_PSEUDO_ENTITY,
      columns: section.columns,
      ...(section.phoneRow !== undefined && { phoneRow: section.phoneRow }),
    }),
    [section.columns, section.phoneRow, listEntityName],
  );
  return {
    sourceEntity,
    listFeatureName: resolved?.featureName,
    listEntityName,
    entity,
    listScreen,
  };
}
