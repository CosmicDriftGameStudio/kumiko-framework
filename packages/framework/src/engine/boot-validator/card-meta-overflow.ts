import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  EditLayout,
  EditRelatedListSection,
  EntityListScreenDefinition,
  ListColumnSpec,
  ListRowAction,
} from "@cosmicdrift/kumiko-types/screen";
import {
  CARD_META_MAX,
  cardColumnRoles,
  cardFileDisplayKind,
  cardMetaLines,
  referencedFileFieldOf,
} from "../../ui-types/card-column-roles.ts";
import { LIST_ROW_META_COLUMNS } from "../../ui-types/list-row-meta.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import {
  isFieldsEditSection,
  normalizeEditField,
  normalizeListColumn,
  sectionFieldSpecs,
} from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import type { BootWarningSink } from "./boot-warning.ts";
import { CARD_META_OVERFLOW_RULES } from "./card-meta-overflow-rules.ts";

export type CardMetaOverflow = {
  readonly feature: string;
  readonly screen: string;
  readonly location?: string;
  readonly count: number;
  readonly fields: readonly string[];
};

// Mirrors the type resolution of headless computeListViewModel; only the
// "select" outcome matters for the card status role.
function resolveColumnType(
  spec: ListColumnSpec,
  storedType: string | undefined,
  entity: EntityDefinition | undefined,
): string {
  const col = normalizeListColumn(spec);
  if (col.refEntity !== undefined && (storedType === undefined || storedType === "text")) {
    return "reference";
  }
  if (storedType !== undefined) return storedType;
  const derived = entity?.derivedFields?.[col.field];
  if (derived !== undefined) return derived.valueType;
  return LIST_ROW_META_COLUMNS[col.field] ?? "text";
}

type MetaOverflow = Pick<CardMetaOverflow, "count" | "fields">;

function metaOverflowOf(
  columns: readonly ListColumnSpec[],
  storedTypeOf: (field: string) => string | undefined,
  entity: EntityDefinition | undefined,
): MetaOverflow | undefined {
  // A hidden column starts out of the table and the card alike.
  const startVisible = columns.filter((spec) => normalizeListColumn(spec).hidden !== true);
  const cardColumns = startVisible.map((spec) => {
    const col = normalizeListColumn(spec);
    const type = resolveColumnType(spec, storedTypeOf(col.field), entity);
    const fileKind = cardFileDisplayKind(type, col.renderer);
    return {
      field: col.field,
      type,
      renderer: col.renderer,
      hideOnNarrow: col.hideOnNarrow,
      narrowInline: col.narrowInline,
      cardBadge: col.cardBadge,
      cardTitle: col.cardTitle,
      cardTime: col.cardTime,
      cardAbove: col.cardAbove,
      hint: col.hint,
      emphasis: col.emphasis,
      ...(fileKind !== undefined && { fileDisplay: { kind: fileKind } }),
    };
  });
  // The card draws `cardAbove` columns above the title, not as meta lines.
  const meta = cardColumnRoles(cardColumns).meta.filter((col) => col.cardAbove !== true);
  const lineCount = cardMetaLines(meta).length;
  if (lineCount <= CARD_META_MAX) return undefined;
  return { count: lineCount, fields: meta.map((col) => col.field) };
}

function refTargetOf(features: readonly FeatureDefinition[], ref: string, fromFeature: string) {
  const { featureName, entityName } = parseRefTarget(ref, fromFeature);
  const owner = features.find((feature) => feature.name === featureName);
  return { featureName, entity: owner?.entities?.[entityName] };
}

function relatedListOverflow(
  features: readonly FeatureDefinition[],
  featureName: string,
  section: Pick<EditRelatedListSection, "columns" | "entity">,
): MetaOverflow | undefined {
  const source =
    section.entity === undefined
      ? undefined
      : refTargetOf(features, section.entity, featureName).entity;
  const synthesizedTypes = new Map(
    section.columns.map((spec) => {
      const col = normalizeListColumn(spec);
      return [col.field, col.valueType ?? "text"] as const;
    }),
  );
  return metaOverflowOf(
    section.columns,
    (field) => source?.fields[field]?.type ?? synthesizedTypes.get(field),
    source,
  );
}

type CardList = { readonly location?: string; readonly overflow: MetaOverflow | undefined };

function cardListsOf(
  features: readonly FeatureDefinition[],
  feature: FeatureDefinition,
  screen: FeatureDefinition["screens"][string],
): readonly CardList[] {
  const relatedList = (
    location: string,
    section: Pick<EditRelatedListSection, "columns" | "entity">,
  ): CardList => ({ location, overflow: relatedListOverflow(features, feature.name, section) });
  if (screen.type === "entityList") {
    const entity = feature.entities?.[screen.entity];
    const storedTypeOf = (field: string) => entity?.fields[field]?.type;
    const own = { overflow: metaOverflowOf(screen.columns, storedTypeOf, entity) };
    const row = screen.expandableRow;
    return row === undefined ? [own] : [own, relatedList(`expandableRow "${row.title}"`, row)];
  }
  // The projection shim types every column "text"; only refEntity changes it.
  if (screen.type === "projectionList") {
    return [{ overflow: metaOverflowOf(screen.columns, () => "text", undefined) }];
  }
  if (screen.type !== "projectionDetail") return [];
  const isTabs = screen.layout.mode === "tabs";
  return relatedListSectionsOf(screen).map((section) => {
    const tab = isTabs ? `tab "${section.id ?? section.title}" ` : "";
    return relatedList(`${tab}section "${section.title}"`, section);
  });
}

// Every declaration whose columns the narrow layout draws as a DataTable card.
// Dashboard list panels have their own table and are not covered.
export function collectCardMetaOverflow(
  features: readonly FeatureDefinition[],
): readonly CardMetaOverflow[] {
  return features.flatMap((feature) =>
    Object.values(feature.screens).flatMap((screen) =>
      cardListsOf(features, feature, screen).flatMap(({ location, overflow }) => {
        if (overflow === undefined) return [];
        const place = { feature: feature.name, screen: screen.id };
        return [{ ...place, ...(location !== undefined && { location }), ...overflow }];
      }),
    ),
  );
}

export function validateCardMetaOverflow(features: readonly FeatureDefinition[]): void {
  const overflows = collectCardMetaOverflow(features);
  // skip: nothing overflows, so there is nothing to report
  if (overflows.length === 0) return;
  const lines = overflows.map((o) => {
    const location = o.location === undefined ? "" : ` ${o.location}`;
    return `  - Feature "${o.feature}" screen "${o.screen}"${location}: ${o.count} meta lines from the columns ${o.fields.join(", ")}`;
  });
  throw bootRuleError(CARD_META_OVERFLOW_RULES.overflow, {
    message: `List cards show at most ${CARD_META_MAX} meta lines (all columns except title, status select and hideOnNarrow ones, consecutive narrowInline columns sharing one line); more would be cut off on narrow screens:\n${lines.join("\n")}\nReduce each to ${CARD_META_MAX} lines or mark the other columns hideOnNarrow: true.`,
  });
}

function editLayoutShowsField(layout: EditLayout, field: string): boolean {
  return layout.sections.some(
    (section) =>
      isFieldsEditSection(section) &&
      sectionFieldSpecs(section).some((spec) => normalizeEditField(spec).field === field),
  );
}

// Follows the renderer's row-click targets (create-app hasRowClickTarget) except the
// app-wide createKumikoApp onRowClick, which is client code the boot never sees: a rowClick
// action, a `detailFor` screen, or an entityEdit screen that shows the file field. The edit
// form shows a reference as its picker, so it never reaches a file linked through one.
function rowOpensRecordWithField(
  features: readonly FeatureDefinition[],
  screen: EntityListScreenDefinition,
  field: string,
  viaReference: boolean,
): boolean {
  if (hasRowClickAction(screen.rowActions)) return true;
  return features.some((feature) =>
    Object.values(feature.screens).some(
      (other) =>
        ("detailFor" in other && other.detailFor === screen.entity) ||
        (!viaReference &&
          other.type === "entityEdit" &&
          other.entity === screen.entity &&
          editLayoutShowsField(other.layout, field)),
    ),
  );
}

function hasRowClickAction(rowActions: readonly ListRowAction[] | undefined): boolean {
  return rowActions?.some((action) => "rowClick" in action && action.rowClick === true) === true;
}

// A declared refEntity only applies to a column without a real non-text field, as in the list view model.
function singleReferenceTargetOf(
  col: ReturnType<typeof normalizeListColumn>,
  fieldDef: FieldDefinition | undefined,
): string | undefined {
  if (fieldDef?.type === "reference")
    return fieldDef.multiple === true ? undefined : fieldDef.entity;
  if (fieldDef === undefined || fieldDef.type === "text") return col.refEntity;
  return undefined;
}

// Mirrors the renderer: a single (not multiple) reference without an author renderer
// links the target's file when the target has exactly one file field.
function referenceColumnLinksFile(
  features: readonly FeatureDefinition[],
  featureName: string,
  col: ReturnType<typeof normalizeListColumn>,
  fieldDef: FieldDefinition | undefined,
): boolean {
  if (col.renderer !== undefined) return false;
  const target = singleReferenceTargetOf(col, fieldDef);
  if (target === undefined) return false;
  return referencedFileFieldOf(refTargetOf(features, target, featureName).entity) !== undefined;
}

type ListFileColumn = { readonly field: string; readonly viaReference: boolean };

// Hidden columns whose cell is a file link: a file column, or a reference column whose
// cell links the referenced record's only file.
function hiddenFileColumnsOf(
  features: readonly FeatureDefinition[],
  featureName: string,
  columns: readonly ListColumnSpec[],
  source: EntityDefinition | undefined,
): readonly ListFileColumn[] {
  return columns.flatMap((spec): ListFileColumn[] => {
    const col = normalizeListColumn(spec);
    if (col.hideOnNarrow !== true) return [];
    const fieldDef = source?.fields[col.field];
    if (cardFileDisplayKind(fieldDef?.type ?? col.valueType, col.renderer) === "file") {
      return [{ field: col.field, viaReference: false }];
    }
    return referenceColumnLinksFile(features, featureName, col, fieldDef)
      ? [{ field: col.field, viaReference: true }]
      : [];
  });
}

// A relatedList row opens only through its own rowClick or a rowClick action. Its
// RenderList runs under the section entity's feature when that entity resolves.
function relatedListHiddenFileFields(
  features: readonly FeatureDefinition[],
  featureName: string,
  section: EditRelatedListSection,
): readonly string[] {
  if (section.rowClick !== undefined || hasRowClickAction(section.rowActions)) return [];
  const target =
    section.entity === undefined ? undefined : refTargetOf(features, section.entity, featureName);
  const listFeatureName = target?.entity === undefined ? featureName : target.featureName;
  return hiddenFileColumnsOf(features, listFeatureName, section.columns, target?.entity).map(
    (col) => col.field,
  );
}

export function relatedListSectionsOf(
  screen: FeatureDefinition["screens"][string],
): readonly EditRelatedListSection[] {
  if (screen.type !== "projectionDetail" && screen.type !== "entityEdit") return [];
  return screen.layout.sections.filter(
    (section): section is EditRelatedListSection =>
      "kind" in section && section.kind === "relatedList",
  );
}

// A phone card drops hideOnNarrow columns; when the row opens nothing either, the
// file in such a column cannot be reached on a phone at all.
export function warnOnUnreachableHiddenFileColumns(
  warn: BootWarningSink,
  features: readonly FeatureDefinition[],
): void {
  const report = (featureName: string, where: string, fields: readonly string[]) => {
    // skip: every hidden file column of this list stays reachable
    if (fields.length === 0) return;
    warn({
      kind: "list/hidden-file-column",
      feature: featureName,
      message: `Feature "${featureName}" ${where}: the file column(s) ${fields.join(", ")} are hideOnNarrow and the row opens no record showing them, so a phone cannot reach the file. Drop hideOnNarrow, or add a rowClick action, a detail screen or the field to the edit screen. An app-wide createKumikoApp onRowClick is not visible here; ignore this warning if it opens the file.`,
    });
  };
  for (const feature of features) {
    for (const screen of Object.values(feature.screens)) {
      for (const section of relatedListSectionsOf(screen)) {
        report(
          feature.name,
          `screen "${screen.id}" section "${section.title}"`,
          relatedListHiddenFileFields(features, feature.name, section),
        );
      }
      if (screen.type !== "entityList") continue;
      const unreachable = hiddenFileColumnsOf(
        features,
        feature.name,
        screen.columns,
        feature.entities?.[screen.entity],
      ).filter((col) => !rowOpensRecordWithField(features, screen, col.field, col.viaReference));
      report(
        feature.name,
        `screen "${screen.id}"`,
        unreachable.map((col) => col.field),
      );
    }
  }
}
