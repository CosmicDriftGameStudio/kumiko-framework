import type {
  EditChartSection,
  EditExtensionSection,
  EditRelatedListSection,
  EditStepListSection,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { shownText } from "../shown-text.ts";
import { definedProps, translatedProps } from "./defined-props.ts";
import type {
  EditChartSectionViewModel,
  EditRelatedListSectionViewModel,
  EditSectionViewModel,
  EditStepListSectionViewModel,
  Translate,
} from "./types.ts";

// Malformed entries of the record's array are skipped: the screen must not crash on a bad row.
export function computeStepListSectionViewModel(
  sectionSpec: EditStepListSection,
  values: Readonly<Record<string, unknown>>,
  translate: Translate,
): EditStepListSectionViewModel {
  const raw = values[sectionSpec.field];
  const entries: readonly unknown[] = Array.isArray(raw) ? raw : [];
  const title = recordTextOr(values, sectionSpec.titleField, sectionSpec.title);
  const subtitle = recordTextOr(values, sectionSpec.subtitleField, sectionSpec.subtitle);
  return {
    kind: "stepList" as const,
    ...definedProps(sectionSpec, ["id"]),
    ...(title !== undefined && { title: translateRecordText(translate, title) }),
    ...(subtitle !== undefined && { subtitle: translateRecordText(translate, subtitle) }),
    items: entries.flatMap((entry) => stepListItems(entry, translate)),
  };
}

function stepListItems(entry: unknown, translate: Translate) {
  const title = readOptionalString(entry, "title");
  if (title === undefined) return [];
  const status = readOptionalString(entry, "status");
  const statusTone = propertyOf(entry, "statusTone");
  const description = readOptionalString(entry, "description");
  return [
    {
      title: translateRecordText(translate, title),
      ...(status !== undefined && { status: translateRecordText(translate, status) }),
      ...(isOneOf(SELECT_OPTION_TONES, statusTone) && { statusTone }),
      ...(description !== undefined && {
        description: translateRecordText(translate, description),
      }),
    },
  ];
}

function readOptionalString(entry: unknown, key: string): string | undefined {
  const value = propertyOf(entry, key);
  return typeof value === "string" ? value : undefined;
}

// Record texts may be i18n keys, but the erased marker must never reach translate as one.
function translateRecordText(translate: Translate, text: string): string {
  return text === PII_ERASED_SENTINEL ? shownText(translate, text) : translate(text);
}

// The record's text under `field` when it is a non-empty string, else the declared fallback.
function recordTextOr(
  values: Readonly<Record<string, unknown>>,
  field: string | undefined,
  fallback: string | undefined,
): string | undefined {
  const fromRecord = field === undefined ? undefined : values[field];
  return typeof fromRecord === "string" && fromRecord !== "" ? fromRecord : fallback;
}

export function computeChartSectionViewModel(
  sectionSpec: EditChartSection,
  values: Readonly<Record<string, unknown>>,
  translate: Translate,
): EditChartSectionViewModel {
  const subtitle = recordTextOr(values, sectionSpec.subtitleField, sectionSpec.subtitle);
  return {
    kind: "chart" as const,
    ...definedProps(sectionSpec, ["id"]),
    title: translate(sectionSpec.title),
    ...(subtitle !== undefined && { subtitle: translateRecordText(translate, subtitle) }),
    chart: sectionSpec.chart,
    data: values[sectionSpec.field],
    ...definedProps(sectionSpec, ["actions"]),
  };
}

// relatedList runs its own query — nothing here to resolve against
// entity/values, the spec passes through verbatim.
export function computeRelatedListSectionViewModel(
  sectionSpec: EditRelatedListSection,
  translate: Translate,
  recordValues: Readonly<Record<string, unknown>> = {},
): EditRelatedListSectionViewModel {
  const description = recordTextOr(
    recordValues,
    sectionSpec.descriptionField,
    sectionSpec.description,
  );
  const { emptyState } = sectionSpec;
  return {
    kind: "relatedList" as const,
    ...definedProps(sectionSpec, ["id"]),
    title: translate(sectionSpec.title),
    query: sectionSpec.query,
    columns: sectionSpec.columns,
    ...(description !== undefined && {
      description: translateRecordText(translate, description),
    }),
    ...translatedProps(sectionSpec, ["footnote"], translate),
    ...definedProps(sectionSpec, [
      "headerProgress",
      "display",
      "titleField",
      "metaField",
      "valueField",
      "iconByValue",
      "showHeader",
      "readOnly",
      "testId",
      "pageHelp",
      "parentParam",
      "parentFilter",
      "entity",
      "itemNoun",
      "pageSize",
      "table",
      "defaultSort",
      "serverSortFields",
      "searchable",
      "facets",
      "defaultFilters",
      "rowClick",
      "rowActions",
      "rowActionMode",
      "phoneRow",
      "bulkActions",
      "rowTone",
      "rowActionsWhen",
      "struckWhen",
      "toolbarActions",
      "actions",
      "photoGrid",
    ]),
    ...(emptyState !== undefined && { emptyState: translatedEmptyState(emptyState, translate) }),
  };
}

// The action stays untranslated, like rowActions/toolbarActions: the renderer's
// row-actions builder translates `action.label` at button-build time.
function translatedEmptyState(
  emptyState: NonNullable<EditRelatedListSection["emptyState"]>,
  translate: Translate,
) {
  return {
    title: translate(emptyState.title),
    ...translatedProps(emptyState, ["description"], translate),
    ...definedProps(emptyState, ["action"]),
    ...(emptyState.variants !== undefined && {
      variants: emptyState.variants.map((variant) => ({
        when: variant.when,
        title: translate(variant.title),
        ...translatedProps(variant, ["description"], translate),
      })),
    }),
  };
}

export function buildExtensionSectionViewModel(
  sectionSpec: EditExtensionSection,
  translate: Translate,
): Extract<EditSectionViewModel, { kind: "extension" }> {
  const entityNameOverride = sectionSpec.entityName?.trim();
  return {
    kind: "extension" as const,
    ...definedProps(sectionSpec, ["id"]),
    title: translate(sectionSpec.title),
    ...translatedProps(sectionSpec, ["description", "subtitle", "upNextHint"], translate),
    ...definedProps(sectionSpec, ["summaryField"]),
    component: sectionSpec.component,
    contributesToFormSubmit: sectionSpec.contributesToFormSubmit === true,
    // A blank override must fall back to the host value: the renderer's `??`
    // would otherwise pass "" through to the mounted extension.
    ...(entityNameOverride && { entityName: entityNameOverride }),
    ...definedProps(sectionSpec, ["actions"]),
  };
}
