import type {
  EditChartSection,
  EditExtensionSection,
  EditFieldSpec,
  EditFieldsSection,
  EditRelatedListSection,
  EditSectionSpec,
  EditStepListSection,
  EditWriteFormSection,
  EmbeddedListEditSpec,
  EntityDefinition,
  EntityEditScreenDefinition,
  FieldAffix,
  FieldCondition,
  FormDerivationScreen,
  ParsedRefTarget,
  RowAction,
  StepListItem,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  availableSelectOptions,
  evalFieldCondition,
  isExtensionEditSection,
  isFieldRequired,
  isFieldsEditSection,
  isFieldVisible,
  isFormDerivationInputMode,
  isUnusedFallbackOperand,
  isWriteFormEditSection,
  normalizeEditField,
  parseRefTarget,
  sectionFieldSpecs,
  WRITE_FORM_SECTION_ENTITY,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type AnyFileFieldDef, SELECT_OPTION_TONES } from "@cosmicdrift/kumiko-types/fields";
import { effectiveFileFieldAccept } from "@cosmicdrift/kumiko-types/file-field-accept";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { buildEmbeddedListCell } from "./embedded-list-cells.ts";
import { resolveFieldText } from "./field-text.ts";
import { buildOptionLabels, fieldLabelKey, fieldOptionLabelKey } from "./list.ts";
import type {
  EditChartSectionViewModel,
  EditFieldViewModel,
  EditRelatedListSectionViewModel,
  EditSectionViewModel,
  EditStepListSectionViewModel,
  EditViewModel,
  EditWriteFormSectionViewModel,
  EmbeddedListCellViewModel,
  Translate,
} from "./types.ts";

export type ComputeEditViewModelInput<
  TValues extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> = {
  readonly screen: EntityEditScreenDefinition;
  readonly entity: Pick<EntityDefinition, "fields" | "defaultCurrency">;
  readonly values: TValues;
  readonly translate: Translate;
  readonly featureName: string;
  /** Which write the form drives. Applies the screen's `writeExcludedFields`
   *  for that verb (create hides them, update shows them read-only); omitted
   *  means no exclusion applies. */
  readonly mode?: EditFormMode;
  /** The record being edited; omitted on create. */
  readonly entityId?: string;
  /** actionForm `derive`: computed fields render read-only (and never block submit
   *  as required) unless their derivation currently leaves them to the user. */
  readonly derivation?: FormDerivationScreen;
  /** Qualified name of the actionForm or configEdit screen this form belongs to. File fields then
   *  upload for that screen (`uploadActionForm`) instead of for an entity; the server resolves the
   *  field from the screen. Set explicitly: secretMint and confirm forms share the pseudo-entity
   *  but cannot take uploads. */
  readonly actionFormScreenQn?: string;
};

export type EditFormMode = "create" | "update";

// Resolves a writeForm section's own fieldDefs/fields through the same
// per-field pipeline as a plain fields section, by reusing the pipeline
// itself rather than duplicating it: wrap fieldDefs/fields as a throwaway
// entityEdit screen (same "synthesize a pseudo-entity" idiom as the shims in
// packages/renderer/src/app/*-shim.ts) and recurse into computeEditViewModel
// once. Split out of computeEditViewModel's section-map to keep that
// function's own complexity from absorbing this branch's decision points.
export function computeWriteFormSectionViewModel<TValues extends Readonly<Record<string, unknown>>>(
  sectionSpec: EditWriteFormSection,
  screenId: string,
  values: TValues,
  translate: Translate,
  featureName: string,
): EditWriteFormSectionViewModel {
  const innerEntity: EntityDefinition = { fields: sectionSpec.fieldDefs } as EntityDefinition;
  const innerScreen: EntityEditScreenDefinition = {
    id: `${screenId}:${sectionSpec.id ?? "write-form"}`,
    type: "entityEdit",
    entity: WRITE_FORM_SECTION_ENTITY,
    layout: {
      sections: [{ kind: "fields", fields: sectionSpec.fields, columns: sectionSpec.columns }],
    },
  };
  const inner = computeEditViewModel({
    screen: innerScreen,
    entity: innerEntity,
    values,
    translate,
    featureName,
  });
  const innerSection = inner.sections[0];
  const innerFields = innerSection?.kind === "fields" ? innerSection.fields : [];
  // A handler saving the file through the host entity's executor only binds uploads stored as that
  // entity's field, so the hints name it instead of the pseudo-entity.
  const { uploadEntity } = sectionSpec;
  const fields =
    uploadEntity === undefined
      ? innerFields
      : innerFields.map((field) =>
          field.entityType === undefined ? field : { ...field, entityType: uploadEntity },
        );
  return {
    kind: "writeForm" as const,
    ...(sectionSpec.title !== undefined && { title: translate(sectionSpec.title) }),
    ...(sectionSpec.description !== undefined && {
      description: translate(sectionSpec.description),
    }),
    ...(sectionSpec.descriptionNarrow !== undefined && {
      descriptionNarrow: translate(sectionSpec.descriptionNarrow),
    }),
    columns: sectionSpec.columns ?? 1,
    fields,
    ...(sectionSpec.icon !== undefined && { icon: sectionSpec.icon }),
    ...(sectionSpec.placement === "footer" && { placement: "footer" as const }),
    ...(sectionSpec.handler !== undefined && { handler: sectionSpec.handler }),
    ...(sectionSpec.submitLabel !== undefined && {
      submitLabel: translate(sectionSpec.submitLabel),
    }),
    ...(sectionSpec.submitWith !== undefined && { submitWith: sectionSpec.submitWith }),
    ...(sectionSpec.actions !== undefined && { actions: sectionSpec.actions }),
  };
}

// A section whose only content is an action (a conditional field plus a delete button) stays on the screen.
function hasVisibleContent(
  fields: readonly EditFieldViewModel[],
  actions: readonly RowAction[] | undefined,
  values: Readonly<Record<string, unknown>>,
): boolean {
  if (fields.some((field) => field.visible)) return true;
  return (actions ?? []).some(
    (action) => action.visible === undefined || evalFieldCondition(action.visible, values),
  );
}

// Untitled section (flat form) → no h3; translate only what is set.
function translateSectionTexts(
  section: {
    readonly title?: string | undefined;
    readonly description?: string | undefined;
    readonly subtitle?: string | undefined;
    readonly upNextHint?: string | undefined;
  },
  translate: Translate,
): { title?: string; description?: string; subtitle?: string; upNextHint?: string } {
  return {
    ...(section.title !== undefined && { title: translate(section.title) }),
    ...(section.description !== undefined && { description: translate(section.description) }),
    ...(section.subtitle !== undefined && { subtitle: translate(section.subtitle) }),
    ...(section.upNextHint !== undefined && { upNextHint: translate(section.upNextHint) }),
  };
}

function wasEmptiedByWriteExclusion(
  declaredFieldSpecs: readonly EditFieldSpec[],
  remainingFields: readonly EditFieldViewModel[],
): boolean {
  return declaredFieldSpecs.length > 0 && remainingFields.length === 0;
}

function readOptionalString(entry: unknown, key: string): string | undefined {
  const value = propertyOf(entry, key);
  return typeof value === "string" ? value : undefined;
}

function readStepListItem(entry: unknown): StepListItem | undefined {
  const title = readOptionalString(entry, "title");
  if (title === undefined) return undefined;
  const status = readOptionalString(entry, "status");
  const statusTone = propertyOf(entry, "statusTone");
  const description = readOptionalString(entry, "description");
  return {
    title,
    ...(status !== undefined && { status }),
    ...(isOneOf(SELECT_OPTION_TONES, statusTone) && { statusTone }),
    ...(description !== undefined && { description }),
  };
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

// Malformed entries of the record's array are skipped: the screen must not crash on a bad row.
export function computeStepListSectionViewModel(
  sectionSpec: EditStepListSection,
  values: Readonly<Record<string, unknown>>,
  translate: Translate,
): EditStepListSectionViewModel {
  const raw = values[sectionSpec.field];
  const items = Array.isArray(raw) ? raw : [];
  const recordTitle =
    sectionSpec.titleField === undefined ? undefined : values[sectionSpec.titleField];
  const title =
    typeof recordTitle === "string" && recordTitle !== "" ? recordTitle : sectionSpec.title;
  const subtitle = recordTextOr(values, sectionSpec.subtitleField, sectionSpec.subtitle);
  return {
    kind: "stepList" as const,
    ...(sectionSpec.id !== undefined && { id: sectionSpec.id }),
    ...(title !== undefined && { title: translate(title) }),
    ...(subtitle !== undefined && { subtitle: translate(subtitle) }),
    items: items.flatMap((entry: unknown) => {
      const item = readStepListItem(entry);
      if (item === undefined) return [];
      const { title, status, statusTone, description } = item;
      return [
        {
          title: translate(title),
          ...(status !== undefined && { status: translate(status) }),
          ...(statusTone !== undefined && { statusTone }),
          ...(description !== undefined && { description: translate(description) }),
        },
      ];
    }),
  };
}

export function computeChartSectionViewModel(
  sectionSpec: EditChartSection,
  values: Readonly<Record<string, unknown>>,
  translate: Translate,
): EditChartSectionViewModel {
  const subtitle = recordTextOr(values, sectionSpec.subtitleField, sectionSpec.subtitle);
  return {
    kind: "chart" as const,
    ...(sectionSpec.id !== undefined && { id: sectionSpec.id }),
    title: translate(sectionSpec.title),
    ...(subtitle !== undefined && { subtitle: translate(subtitle) }),
    chart: sectionSpec.chart,
    data: values[sectionSpec.field],
    ...(sectionSpec.actions !== undefined && { actions: sectionSpec.actions }),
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
  return {
    kind: "relatedList" as const,
    ...(sectionSpec.id !== undefined && { id: sectionSpec.id }),
    title: translate(sectionSpec.title),
    query: sectionSpec.query,
    columns: sectionSpec.columns,
    ...(description !== undefined && { description: translate(description) }),
    ...(sectionSpec.footnote !== undefined && { footnote: translate(sectionSpec.footnote) }),
    ...(sectionSpec.headerProgress !== undefined && {
      headerProgress: sectionSpec.headerProgress,
    }),
    ...(sectionSpec.display !== undefined && { display: sectionSpec.display }),
    ...(sectionSpec.titleField !== undefined && { titleField: sectionSpec.titleField }),
    ...(sectionSpec.metaField !== undefined && { metaField: sectionSpec.metaField }),
    ...(sectionSpec.valueField !== undefined && { valueField: sectionSpec.valueField }),
    ...(sectionSpec.showHeader !== undefined && { showHeader: sectionSpec.showHeader }),
    ...(sectionSpec.readOnly !== undefined && { readOnly: sectionSpec.readOnly }),
    ...relatedListQueryProps(sectionSpec),
    ...relatedListRowProps(sectionSpec),
    ...relatedListEmptyStateProps(sectionSpec, translate),
  };
}

function relatedListQueryProps(sectionSpec: EditRelatedListSection) {
  return {
    ...(sectionSpec.testId !== undefined && { testId: sectionSpec.testId }),
    ...(sectionSpec.pageHelp !== undefined && { pageHelp: sectionSpec.pageHelp }),
    ...(sectionSpec.parentParam !== undefined && { parentParam: sectionSpec.parentParam }),
    ...(sectionSpec.parentFilter !== undefined && { parentFilter: sectionSpec.parentFilter }),
    ...(sectionSpec.entity !== undefined && { entity: sectionSpec.entity }),
    ...(sectionSpec.itemNoun !== undefined && { itemNoun: sectionSpec.itemNoun }),
    ...(sectionSpec.pageSize !== undefined && { pageSize: sectionSpec.pageSize }),
    ...(sectionSpec.table !== undefined && { table: sectionSpec.table }),
    ...(sectionSpec.defaultSort !== undefined && { defaultSort: sectionSpec.defaultSort }),
    ...(sectionSpec.serverSortFields !== undefined && {
      serverSortFields: sectionSpec.serverSortFields,
    }),
    ...(sectionSpec.searchable !== undefined && { searchable: sectionSpec.searchable }),
    ...(sectionSpec.facets !== undefined && { facets: sectionSpec.facets }),
    ...(sectionSpec.defaultFilters !== undefined && {
      defaultFilters: sectionSpec.defaultFilters,
    }),
  };
}

function relatedListRowProps(sectionSpec: EditRelatedListSection) {
  return {
    ...(sectionSpec.rowClick !== undefined && { rowClick: sectionSpec.rowClick }),
    ...(sectionSpec.rowActions !== undefined && { rowActions: sectionSpec.rowActions }),
    ...(sectionSpec.rowActionMode !== undefined && { rowActionMode: sectionSpec.rowActionMode }),
    ...(sectionSpec.bulkActions !== undefined && { bulkActions: sectionSpec.bulkActions }),
    ...(sectionSpec.rowTone !== undefined && { rowTone: sectionSpec.rowTone }),
    ...(sectionSpec.rowActionsWhen !== undefined && {
      rowActionsWhen: sectionSpec.rowActionsWhen,
    }),
    ...(sectionSpec.struckWhen !== undefined && { struckWhen: sectionSpec.struckWhen }),
    ...(sectionSpec.toolbarActions !== undefined && { toolbarActions: sectionSpec.toolbarActions }),
    ...(sectionSpec.actions !== undefined && { actions: sectionSpec.actions }),
    ...(sectionSpec.photoGrid !== undefined && { photoGrid: sectionSpec.photoGrid }),
  };
}

function relatedListEmptyStateProps(sectionSpec: EditRelatedListSection, translate: Translate) {
  const { emptyState } = sectionSpec;
  if (emptyState === undefined) return {};
  return {
    emptyState: {
      title: translate(emptyState.title),
      ...(emptyState.description !== undefined && {
        description: translate(emptyState.description),
      }),
      // Action stays untranslated, same convention as rowActions/
      // toolbarActions above — the renderer's row-actions builder
      // translates `action.label` at button-build time.
      ...(emptyState.action !== undefined && { action: emptyState.action }),
      ...(emptyState.variants !== undefined && {
        variants: emptyState.variants.map((variant) => ({
          when: variant.when,
          title: translate(variant.title),
          ...(variant.description !== undefined && {
            description: translate(variant.description),
          }),
        })),
      }),
    },
  };
}

// --- Per-field-type view-model hints ------------------------------------
// Split out of the field-map callback below (was one function covering
// every field type's derivation, growing into a single complexity hotspot)
// so each field-type family stays its own small, independently reviewable
// unit. Pure data derivation, no side effects — each returns only the keys
// its own field type ever sets.

type EntityFieldDef = NonNullable<EntityDefinition["fields"][string]>;
type NormalizedEditField = ReturnType<typeof normalizeEditField>;

function translateAffix(affix: FieldAffix, translate: Translate): FieldAffix {
  return typeof affix === "string" ? translate(affix) : affix;
}

type FieldAffixHints = Pick<
  EditFieldViewModel,
  | "placeholder"
  | "emptyLabel"
  | "prefix"
  | "suffix"
  | "fillAction"
  | "codeRequest"
  | "optionDescriptions"
  | "aiAssist"
  | "editor"
  | "valueChips"
  | "concealed"
  | "badge"
  | "hintField"
  | "hideOnNarrow"
  | "actions"
  | "copyable"
>;

function contextDocumentHints(
  normalized: NormalizedEditField,
  documentFieldNames: ReadonlySet<string>,
): Pick<EditFieldViewModel, "contextDocumentFields"> {
  const names = (normalized.aiAssist?.contextFields ?? []).filter((name) =>
    documentFieldNames.has(name),
  );
  return names.length > 0 ? { contextDocumentFields: names } : {};
}

type NormalizedAiAssist = NonNullable<NormalizedEditField["aiAssist"]>;
type NormalizedBadge = NonNullable<NormalizedEditField["badge"]>;

function translateAiAssist(
  aiAssist: NormalizedAiAssist,
  translate: Translate,
): NonNullable<EditFieldViewModel["aiAssist"]> {
  return {
    query: aiAssist.query,
    resultField: aiAssist.resultField,
    ...(aiAssist.noteField !== undefined && { noteField: aiAssist.noteField }),
    ...(aiAssist.contextFields !== undefined && { contextFields: aiAssist.contextFields }),
    ...(aiAssist.autoRun !== undefined && { autoRun: aiAssist.autoRun }),
    ...(aiAssist.chips !== undefined && {
      chips: aiAssist.chips.map((chip) => ({ ...chip, label: translate(chip.label) })),
    }),
    ...(aiAssist.prompt !== undefined && {
      prompt: {
        param: aiAssist.prompt.param,
        ...(aiAssist.prompt.placeholder !== undefined && {
          placeholder: translate(aiAssist.prompt.placeholder),
        }),
      },
    }),
  };
}

function translateBadge(
  badge: NormalizedBadge,
  translate: Translate,
): NonNullable<EditFieldViewModel["badge"]> {
  return "label" in badge ? { label: translate(badge.label), tone: badge.tone } : badge;
}

function deriveFieldAffixHints(
  normalized: NormalizedEditField,
  translate: Translate,
): FieldAffixHints {
  return {
    ...deriveTranslatedAffixHints(normalized, translate),
    ...deriveFieldFlagHints(normalized),
  };
}

function deriveTranslatedAffixHints(
  normalized: NormalizedEditField,
  translate: Translate,
): FieldAffixHints {
  return {
    ...(normalized.placeholder !== undefined && { placeholder: translate(normalized.placeholder) }),
    ...(normalized.emptyLabel !== undefined && { emptyLabel: translate(normalized.emptyLabel) }),
    ...(normalized.prefix !== undefined && {
      prefix: translateAffix(normalized.prefix, translate),
    }),
    ...(normalized.suffix !== undefined && {
      suffix: translateAffix(normalized.suffix, translate),
    }),
    ...(normalized.fillAction !== undefined && {
      fillAction: { ...normalized.fillAction, label: translate(normalized.fillAction.label) },
    }),
    ...(normalized.codeRequest !== undefined && {
      codeRequest: {
        ...normalized.codeRequest,
        label: translate(normalized.codeRequest.label),
        sentText: translate(normalized.codeRequest.sentText),
      },
    }),
    ...(normalized.optionDescriptions !== undefined && {
      optionDescriptions: Object.fromEntries(
        Object.entries(normalized.optionDescriptions).map(([value, key]) => [
          value,
          translate(key),
        ]),
      ),
    }),
    ...(normalized.aiAssist !== undefined && {
      aiAssist: translateAiAssist(normalized.aiAssist, translate),
    }),
    ...(normalized.badge !== undefined && {
      badge: translateBadge(normalized.badge, translate),
    }),
  };
}

function deriveFieldFlagHints(normalized: NormalizedEditField): FieldAffixHints {
  return {
    ...(normalized.editor !== undefined && { editor: normalized.editor }),
    ...(normalized.valueChips !== undefined && { valueChips: normalized.valueChips }),
    ...(normalized.concealed === true && { concealed: true as const }),
    ...(normalized.hintField !== undefined && { hintField: normalized.hintField }),
    ...(normalized.hideOnNarrow === true && { hideOnNarrow: true as const }),
    ...(normalized.actions !== undefined && { actions: normalized.actions }),
    ...(normalized.copyable === true && { copyable: true as const }),
  };
}

type SelectFieldHints = Pick<
  EditFieldViewModel,
  | "options"
  | "optionLabels"
  | "display"
  | "radioVariant"
  | "optionTones"
  | "optionDescriptions"
  | "columns"
  | "maxRows"
  | "selectOptionsQuery"
  | "selectOptionsAvailabilityQuery"
>;

function deriveSelectOptionsQuery(
  fieldDef: EntityFieldDef,
): Pick<EditFieldViewModel, "selectOptionsQuery"> {
  return (fieldDef.type === "select" || fieldDef.type === "multiSelect") &&
    fieldDef.optionsQuery !== undefined
    ? {
        selectOptionsQuery: {
          query: fieldDef.optionsQuery,
          payload: fieldDef.optionsQueryPayload ?? {},
        },
      }
    : {};
}

function deriveSelectOptionsAvailabilityQuery(
  fieldDef: EntityFieldDef,
): Pick<EditFieldViewModel, "selectOptionsAvailabilityQuery"> {
  if (fieldDef.type === "multiSelect") {
    return fieldDef.optionsAvailabilityQuery !== undefined
      ? {
          selectOptionsAvailabilityQuery: { query: fieldDef.optionsAvailabilityQuery, payload: {} },
        }
      : {};
  }
  return fieldDef.type === "select" && fieldDef.optionsAvailabilityQuery !== undefined
    ? {
        selectOptionsAvailabilityQuery: {
          query: fieldDef.optionsAvailabilityQuery,
          payload: fieldDef.optionsQueryPayload ?? {},
        },
      }
    : {};
}

// A stored value that conditionalOptions no longer allows stays listed, so the
// form shows it (flagged on submit) instead of silently dropping it.
function selectableOptions(
  fieldDef: EntityFieldDef,
  fieldName: string,
  values: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  if (fieldDef.type === "multiSelect") return fieldDef.options;
  if (fieldDef.type !== "select") return undefined;
  if (!fieldDef.conditionalOptions) return fieldDef.options;
  const available = availableSelectOptions(fieldDef, values);
  const current = values[fieldName];
  return fieldDef.options.filter((option) => available.includes(option) || option === current);
}

function deriveSelectDisplay(
  fieldDef: EntityFieldDef,
): Pick<EditFieldViewModel, "display" | "radioVariant" | "optionTones"> {
  const declaredDisplay =
    fieldDef.type === "multiSelect" || fieldDef.type === "select" ? fieldDef.display : undefined;
  // The renderer's heuristic counts options, so a filtered list would switch widgets with the discriminator.
  const display =
    declaredDisplay ??
    (fieldDef.type === "select" && fieldDef.conditionalOptions ? "dropdown" : undefined);
  return {
    ...(display !== undefined && { display }),
    ...(fieldDef.type === "select" &&
      fieldDef.radioVariant !== undefined && { radioVariant: fieldDef.radioVariant }),
    ...(fieldDef.type === "select" &&
      fieldDef.optionTones !== undefined && { optionTones: fieldDef.optionTones }),
  };
}

function deriveOptionDescriptions(
  fieldDef: EntityFieldDef,
  translate: Translate,
): Pick<EditFieldViewModel, "optionDescriptions"> {
  if (fieldDef.type !== "select" || fieldDef.optionDescriptions === undefined) return {};
  const entries = Object.entries(fieldDef.optionDescriptions).flatMap(
    ([value, key]): readonly (readonly [string, string])[] =>
      key === undefined ? [] : [[value, translate(key)]],
  );
  return entries.length > 0 ? { optionDescriptions: Object.fromEntries(entries) } : {};
}

function deriveSelectFieldHints(
  fieldDef: EntityFieldDef,
  translate: Translate,
  featureName: string,
  entityName: string,
  fieldName: string,
  values: Readonly<Record<string, unknown>>,
): SelectFieldHints {
  const options = selectableOptions(fieldDef, fieldName, values);
  const optionLabels =
    options !== undefined
      ? buildOptionLabels(
          translate,
          (value) => fieldOptionLabelKey(featureName, entityName, fieldName, value),
          options,
        )
      : undefined;
  const columns = fieldDef.type === "multiSelect" ? fieldDef.columns : undefined;
  const maxRows = fieldDef.type === "multiSelect" ? fieldDef.maxRows : undefined;
  return {
    ...deriveSelectOptionsQuery(fieldDef),
    ...deriveSelectOptionsAvailabilityQuery(fieldDef),
    ...(options !== undefined && { options }),
    ...(optionLabels !== undefined && { optionLabels }),
    ...deriveSelectDisplay(fieldDef),
    ...deriveOptionDescriptions(fieldDef, translate),
    ...(columns !== undefined && { columns }),
    ...(maxRows !== undefined && { maxRows }),
  };
}

type TextFieldHints = Pick<
  EditFieldViewModel,
  "multiline" | "format" | "writeOnly" | "sensitive" | "autoComplete" | "fileInput"
>;

function deriveTextFieldHints(fieldDef: EntityFieldDef): TextFieldHints {
  const multiline =
    fieldDef.type === "text" || fieldDef.type === "longText" ? fieldDef.multiline : undefined;
  const format = fieldDef.type === "text" ? fieldDef.format : undefined;
  const writeOnly = fieldDef.type === "text" && fieldDef.writeOnly === true;
  const autoComplete = fieldDef.type === "text" ? fieldDef.autoComplete : undefined;
  const fileInput = fieldDef.type === "text" ? fieldDef.fileInput : undefined;
  return {
    ...(fileInput !== undefined && { fileInput }),
    ...(multiline !== undefined && { multiline }),
    ...(autoComplete !== undefined && { autoComplete }),
    ...(format !== undefined && { format }),
    ...(writeOnly && { writeOnly: true as const }),
    ...("sensitive" in fieldDef && fieldDef.sensitive === true && { sensitive: true as const }),
  };
}

// files/images field defs carry no `required` property.
type DateFieldHints = Pick<EditFieldViewModel, "wallClock" | "min" | "max" | "dateLocale">;

function deriveDateFieldHints(fieldDef: EntityFieldDef): DateFieldHints {
  const wallClock =
    fieldDef.type === "timestamp" && fieldDef.locatedBy !== undefined ? true : undefined;
  const dateBounds =
    fieldDef.type === "date" ||
    fieldDef.type === "timestamp" ||
    fieldDef.type === "locatedTimestamp"
      ? fieldDef
      : undefined;
  return {
    ...(wallClock !== undefined && { wallClock }),
    ...(dateBounds?.min !== undefined && { min: dateBounds.min }),
    ...(dateBounds?.max !== undefined && { max: dateBounds.max }),
    ...(dateBounds?.locale !== undefined && { dateLocale: dateBounds.locale }),
  };
}

type NumericFieldHints = Pick<EditFieldViewModel, "grouping" | "currency" | "unit">;

function deriveNumericFieldHints(
  fieldDef: EntityFieldDef,
  resolvedCurrency: string,
): NumericFieldHints {
  const grouping = fieldDef.type === "number" ? fieldDef.grouping : undefined;
  return {
    ...(grouping !== undefined && { grouping }),
    ...(fieldDef.type === "money" && { currency: resolvedCurrency }),
    ...(fieldDef.type === "number" && fieldDef.unit !== undefined && { unit: fieldDef.unit }),
  };
}

type ReferenceFieldHints = Pick<
  EditFieldViewModel,
  "refEntity" | "refFeature" | "refLabelField" | "refOptionsQuery" | "refMultiple"
>;

// Declared reference metadata (EditFieldSpec.refEntity) takes priority over
// fieldDef.type — see computeEditViewModel's effectiveType, same reasoning.
function deriveReferenceFieldHints(
  fieldDef: EntityFieldDef,
  normalized: NormalizedEditField,
  declaredRefTarget: ParsedRefTarget | undefined,
  featureName: string,
): ReferenceFieldHints {
  const refRaw =
    declaredRefTarget === undefined && fieldDef.type === "reference" ? fieldDef.entity : undefined;
  const refTarget =
    declaredRefTarget ?? (refRaw !== undefined ? parseRefTarget(refRaw, featureName) : undefined);
  const refLabelField =
    declaredRefTarget !== undefined
      ? (normalized.refLabelField ?? "id")
      : fieldDef.type === "reference"
        ? (fieldDef.labelField ?? "id")
        : undefined;
  return {
    ...(refTarget?.entityName !== undefined && { refEntity: refTarget.entityName }),
    ...(refTarget?.featureName !== undefined && { refFeature: refTarget.featureName }),
    ...(refLabelField !== undefined && { refLabelField }),
    ...deriveReferenceMultiHints(fieldDef, declaredRefTarget),
  };
}

type ReferenceMultiHints = Pick<EditFieldViewModel, "refOptionsQuery" | "refMultiple">;

// Declared reference metadata has no `multiple` or `optionsQuery` concept
// (it targets row-meta/derived fields, always single-valued and resolved
// through the target entity) — only a real ReferenceFieldDef carries them.
function deriveReferenceMultiHints(
  fieldDef: EntityFieldDef,
  declaredRefTarget: ParsedRefTarget | undefined,
): ReferenceMultiHints {
  const ownReferenceDef =
    declaredRefTarget === undefined && fieldDef.type === "reference" ? fieldDef : undefined;
  const refMultiple =
    ownReferenceDef === undefined ? undefined : (ownReferenceDef.multiple ?? false);
  return {
    ...(ownReferenceDef?.optionsQuery !== undefined && {
      refOptionsQuery: ownReferenceDef.optionsQuery,
    }),
    ...(refMultiple !== undefined && { refMultiple }),
  };
}

type FileFieldHints = Pick<
  EditFieldViewModel,
  | "accept"
  | "maxSize"
  | "maxCount"
  | "entityType"
  | "uploadActionForm"
  | "entityId"
  | "fieldName"
  | "imageVariant"
  | "capture"
  | "fileDisplay"
>;

// file/image: entityType/fieldName travel with the upload POST so the
// endpoint validates against the right field definition.
function isFileFieldType(fieldDef: EntityFieldDef): fieldDef is AnyFileFieldDef {
  return (
    fieldDef.type === "file" ||
    fieldDef.type === "image" ||
    fieldDef.type === "files" ||
    fieldDef.type === "images"
  );
}

function deriveImageHints(
  fieldDef: AnyFileFieldDef,
): Pick<EditFieldViewModel, "imageVariant" | "capture"> {
  if (fieldDef.type !== "image" && fieldDef.type !== "images") return {};
  const imageVariant = Object.keys(fieldDef.variants ?? {})[0];
  return {
    ...(imageVariant !== undefined && { imageVariant }),
    ...(fieldDef.capture !== undefined && { capture: fieldDef.capture }),
  };
}

function deriveFileFieldHints(
  fieldDef: EntityFieldDef,
  entityName: string,
  fieldName: string,
  entityId: string | undefined,
  actionFormScreenQn: string | undefined,
): FileFieldHints {
  if (!isFileFieldType(fieldDef)) return {};
  const isList = fieldDef.type === "files" || fieldDef.type === "images";
  const maxCount = isList ? fieldDef.maxCount : undefined;
  const fileDisplay = isList ? fieldDef.display : undefined;
  const accept = effectiveFileFieldAccept(fieldDef);
  return {
    ...(fileDisplay !== undefined && { fileDisplay }),
    ...(accept !== undefined && { accept }),
    ...(fieldDef.maxSize !== undefined && { maxSize: fieldDef.maxSize }),
    ...(maxCount !== undefined && { maxCount }),
    ...(actionFormScreenQn !== undefined
      ? { uploadActionForm: actionFormScreenQn }
      : { entityType: entityName }),
    fieldName,
    ...(entityId !== undefined && { entityId }),
    ...deriveImageHints(fieldDef),
  };
}

type EmbeddedListHints = Pick<
  EditFieldViewModel,
  | "embeddedListCells"
  | "embeddedListMinItems"
  | "embeddedListMaxItems"
  | "embeddedListDerived"
  | "embeddedListTotals"
  | "embeddedListCurrency"
  | "embeddedListFixedRows"
  | "embeddedListUploadTarget"
>;

// Embedded-LIST field (`multiple: true`) — per-cell metadata for a renderer
// to draw one row per array item (invoice-positions-style table). A plain
// (non-list) embedded field emits none of this; the renderer tells the two
// apart by whether embeddedListCells is set, not by `type` (which stays
// "embedded" either way).
function deriveEmbeddedListHints(
  fieldDef: EntityFieldDef,
  translate: Translate,
  featureName: string,
  entityName: string,
  fieldName: string,
  resolvedCurrency: string,
  listSpec: EmbeddedListEditSpec | undefined,
  entityId: string | undefined,
): EmbeddedListHints {
  const embeddedListDef =
    fieldDef.type === "embedded" && fieldDef.multiple === true ? fieldDef : undefined;
  const cellContext = { translate, featureName, entityName, fieldName, listSpec };
  const embeddedListCells: readonly EmbeddedListCellViewModel[] | undefined =
    embeddedListDef !== undefined
      ? Object.entries(embeddedListDef.schema).map(([subFieldName, subField]) =>
          buildEmbeddedListCell(subFieldName, subField, cellContext),
        )
      : undefined;
  return {
    ...(embeddedListCells !== undefined && { embeddedListCells }),
    ...(embeddedListDef?.minItems !== undefined && {
      embeddedListMinItems: embeddedListDef.minItems,
    }),
    ...(embeddedListDef?.maxItems !== undefined && {
      embeddedListMaxItems: embeddedListDef.maxItems,
    }),
    ...(embeddedListDef?.derived !== undefined && {
      embeddedListDerived: embeddedListDef.derived,
    }),
    ...(embeddedListDef?.totals !== undefined && {
      embeddedListTotals: embeddedListDef.totals,
    }),
    // Currency lives on the head aggregate (entity.defaultCurrency), not per
    // row — one value for the whole embedded list.
    ...(embeddedListDef !== undefined && { embeddedListCurrency: resolvedCurrency }),
    ...(embeddedListDef !== undefined &&
      listSpec?.fixedRows === true && { embeddedListFixedRows: true }),
    ...(embeddedListCells?.some((cell) => cell.type === "images" || cell.type === "files") ===
      true && {
      embeddedListUploadTarget: {
        entityType: entityName,
        fieldName,
        ...(entityId !== undefined && { entityId }),
      },
    }),
  };
}

function buildExtensionSectionViewModel(
  sectionSpec: EditExtensionSection,
  translate: Translate,
): Extract<EditSectionViewModel, { kind: "extension" }> {
  const entityNameOverride = sectionSpec.entityName?.trim();
  return {
    kind: "extension" as const,
    ...(sectionSpec.id !== undefined && { id: sectionSpec.id }),
    title: translate(sectionSpec.title),
    ...(sectionSpec.description !== undefined && {
      description: translate(sectionSpec.description),
    }),
    ...(sectionSpec.subtitle !== undefined && { subtitle: translate(sectionSpec.subtitle) }),
    ...(sectionSpec.upNextHint !== undefined && { upNextHint: translate(sectionSpec.upNextHint) }),
    ...(sectionSpec.summaryField !== undefined && { summaryField: sectionSpec.summaryField }),
    component: sectionSpec.component,
    contributesToFormSubmit: sectionSpec.contributesToFormSubmit === true,
    // Blank override must fall back to the host value: the renderer's `??`
    // would otherwise pass "" through to the mounted extension.
    ...(entityNameOverride !== undefined &&
      entityNameOverride.length > 0 && { entityName: entityNameOverride }),
    ...(sectionSpec.actions !== undefined && { actions: sectionSpec.actions }),
  };
}

// Pure transform from screen-def + entity-def + row-values to the flat
// section/field tree the renderer draws. FieldConditions are evaluated here
// so the renderer never re-runs them during React render.
// A computed field the user can't currently type into, or a fallback operand
// that the list rows make irrelevant: read-only and never blocking as required.
function isLockedByDerivation(
  derivation: FormDerivationScreen | undefined,
  values: Readonly<Record<string, unknown>>,
  field: string,
): boolean {
  if (derivation === undefined) return false;
  const isDerivedAndLocked =
    derivation.derive?.[field] !== undefined &&
    !isFormDerivationInputMode(derivation, values, field);
  return isDerivedAndLocked || isUnusedFallbackOperand(derivation, values, field);
}

// A screen-spec condition overrides the entity's own visibleWhen / required / requiredWhen.
function isEditFieldVisible(
  normalized: NormalizedEditField,
  fieldDef: EntityFieldDef,
  values: Readonly<Record<string, unknown>>,
): boolean {
  return normalized.visible !== undefined
    ? evalFieldCondition(normalized.visible, values)
    : isFieldVisible(fieldDef, values);
}

function isEditFieldRequired(
  normalized: NormalizedEditField,
  fieldDef: EntityFieldDef,
  values: Readonly<Record<string, unknown>>,
): boolean {
  return normalized.required !== undefined
    ? evalFieldCondition(normalized.required, values)
    : isFieldRequired(fieldDef, values);
}

function computeNonFieldsSectionViewModel(
  sectionSpec: Exclude<EditSectionSpec, EditFieldsSection>,
  screenId: string,
  values: Readonly<Record<string, unknown>>,
  translate: Translate,
  featureName: string,
): EditSectionViewModel {
  if (isExtensionEditSection(sectionSpec)) {
    return buildExtensionSectionViewModel(sectionSpec, translate);
  }
  if (isWriteFormEditSection(sectionSpec)) {
    return computeWriteFormSectionViewModel(sectionSpec, screenId, values, translate, featureName);
  }
  if (sectionSpec.kind === "stepList") {
    return computeStepListSectionViewModel(sectionSpec, values, translate);
  }
  if (sectionSpec.kind === "chart") {
    return computeChartSectionViewModel(sectionSpec, values, translate);
  }
  return computeRelatedListSectionViewModel(sectionSpec, translate, values);
}

export function computeEditViewModel<
  TValues extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(input: ComputeEditViewModelInput<TValues>): EditViewModel {
  const {
    screen,
    entity,
    values,
    translate,
    featureName,
    mode,
    entityId,
    derivation,
    actionFormScreenQn,
  } = input;
  const excludedFields = new Set(mode === undefined ? [] : screen.writeExcludedFields?.[mode]);
  const isHiddenByExclusion = (fieldSpec: EditFieldSpec): boolean =>
    mode === "create" && excludedFields.has(normalizeEditField(fieldSpec).field);

  const documentFieldNames = new Set(
    screen.layout.sections.filter(isFieldsEditSection).flatMap((sectionSpec) =>
      sectionFieldSpecs(sectionSpec)
        .map(normalizeEditField)
        .filter((n) => n.editor === "document")
        .map((n) => n.field),
    ),
  );

  const baseSections: EditSectionViewModel[] = screen.layout.sections.map((sectionSpec) => {
    if (!isFieldsEditSection(sectionSpec)) {
      return computeNonFieldsSectionViewModel(
        sectionSpec,
        screen.id,
        values,
        translate,
        featureName,
      );
    }
    // `groups` flattens into the same per-field pipeline as plain `fields`;
    // the group structure below just re-groups the computed views by name.
    const declaredFieldSpecs = sectionFieldSpecs(sectionSpec);
    const fields: EditFieldViewModel[] = declaredFieldSpecs
      .filter((fieldSpec) => !isHiddenByExclusion(fieldSpec))
      .map((fieldSpec) => {
        const normalized = normalizeEditField(fieldSpec);
        const fieldDef = entity.fields[normalized.field];
        if (!fieldDef) {
          throw new Error(
            `computeEditViewModel: screen "${screen.id}" references unknown field "${normalized.field}" on entity "${screen.entity}"`,
          );
        }
        // Declared reference metadata (EditFieldSpec.refEntity) — for
        // projectionDetail fields, which have no EntityDefinition field to
        // carry a real "reference" type. Takes priority over fieldDef.type
        // below so it also fires against the pseudo-entity that hardcodes
        // every field as "text" (projection-detail-shim) — real entityEdit
        // screens never set this, so their fieldDef.type === "reference"
        // branch is unaffected.
        // A real non-text field (e.g. a `reference` with `multiple`) keeps its own
        // type and hints, as documented on EditFieldSpec.refEntity; the shim's
        // pseudo-entity only ever declares "text".
        const declaredRefTarget = resolveDeclaredRefTarget(normalized, fieldDef, featureName);
        const effectiveType = declaredRefTarget !== undefined ? "reference" : fieldDef.type;
        const textEntity = screen.fieldTextEntities?.[normalized.field] ?? screen.entity;
        const label = resolveFieldText(
          screen.fieldLabels?.[normalized.field] ??
            fieldLabelKey(featureName, textEntity, normalized.field),
          values,
          translate,
        ).text;
        const visible = isEditFieldVisible(normalized, fieldDef, values);
        // `readOnly` (camelCase) is the name on both sides: EditFieldSpec
        // in the engine, and the view-model emitted here. One convention
        // through the stack beats translating at the boundary.
        const lockedByDerivation = isLockedByDerivation(derivation, values, normalized.field);
        const readOnly =
          isReadOnlyByMode(mode, excludedFields, normalized.field) ||
          lockedByDerivation ||
          evalCondition(normalized.readOnly, false, values);
        // `required` on the field-spec overrides the entity-default. A
        // field that's required at the entity-level but marked required:
        // false on the screen (e.g. a soft-onboarding wizard that
        // collects less up-front) respects the screen override.
        const required = !lockedByDerivation && isEditFieldRequired(normalized, fieldDef, values);
        // ponytail: "EUR" mirrors DEFAULT_CURRENCIES[0] from
        // framework/src/engine/field-helpers.ts — headless has no dependency
        // on that module, so the literal is duplicated here instead of
        // importing it just for one fallback string.
        const resolvedCurrency = entity.defaultCurrency ?? "EUR";
        const selectHints = deriveSelectFieldHints(
          fieldDef,
          translate,
          featureName,
          textEntity,
          normalized.field,
          values,
        );
        const textHints = deriveTextFieldHints(fieldDef);
        const dateHints = deriveDateFieldHints(fieldDef);
        const numericHints = deriveNumericFieldHints(fieldDef, resolvedCurrency);
        const referenceHints = deriveReferenceFieldHints(
          fieldDef,
          normalized,
          declaredRefTarget,
          featureName,
        );
        const fileHints = deriveFileFieldHints(
          fieldDef,
          screen.entity,
          normalized.field,
          entityId,
          actionFormScreenQn,
        );
        const embeddedListHints = deriveEmbeddedListHints(
          fieldDef,
          translate,
          featureName,
          screen.entity,
          normalized.field,
          resolvedCurrency,
          normalized.embeddedList,
          entityId,
        );
        const view: EditFieldViewModel = {
          field: normalized.field,
          label,
          type: effectiveType,
          value: values[normalized.field],
          visible,
          readOnly,
          required,
          ...declaredSpanAndRenderer(normalized),
          ...selectHints,
          ...textHints,
          ...dateHints,
          ...numericHints,
          ...referenceHints,
          ...fileHints,
          ...(normalized.icon !== undefined && { icon: normalized.icon }),
          ...deriveFieldAffixHints(normalized, translate),
          ...contextDocumentHints(normalized, documentFieldNames),
          ...embeddedListHints,
        };
        return view;
      });
    // The boot-validator rejects declared-empty sections (screens.ts), but a
    // create-excluded field list can still empty one here: then `visible` is false.
    const visible = hasVisibleContent(fields, sectionSpec.actions, values);
    // Tabs mode renders this section as its own panel, where two columns reads
    // better than the single-column default a stacked form keeps. Applies to
    // entityEdit tabs as well, not just projectionDetail.
    const defaultColumns = screen.layout.mode === "tabs" ? 2 : 1;
    const groups = ("groups" in sectionSpec ? sectionSpec.groups : undefined)
      ?.map((group) => ({ ...group, fields: group.fields.filter((f) => !isHiddenByExclusion(f)) }))
      .filter((group) => group.fields.length > 0)
      .map((group) => ({
        title: translate(group.title),
        columns: group.columns ?? 2,
        ...(group.columns !== undefined && { columnsDeclared: true as const }),
        fields: group.fields.map((fieldSpec) => {
          const fieldName = normalizeEditField(fieldSpec).field;
          const fieldView = fields.find((f) => f.field === fieldName);
          if (fieldView === undefined) {
            throw new Error(
              `computeEditViewModel: screen "${screen.id}" group "${group.title}" references field ` +
                `"${fieldName}" that failed to resolve.`,
            );
          }
          return fieldView;
        }),
      }));
    return {
      kind: "fields" as const,
      ...(sectionSpec.id !== undefined && { id: sectionSpec.id }),
      visible,
      emptiedByWriteExclusion: wasEmptiedByWriteExclusion(declaredFieldSpecs, fields),
      ...translateSectionTexts(sectionSpec, translate),
      ...(sectionSpec.descriptionNarrow !== undefined && {
        descriptionNarrow: translate(sectionSpec.descriptionNarrow),
      }),
      ...(sectionSpec.summaryField !== undefined && { summaryField: sectionSpec.summaryField }),
      columns: sectionSpec.columns ?? defaultColumns,
      ...(sectionSpec.columns !== undefined && { columnsDeclared: true as const }),
      ...(sectionSpec.flow === false && { flow: false as const }),
      fields,
      ...(groups !== undefined && { groups }),
      ...(sectionSpec.icon !== undefined && { icon: sectionSpec.icon }),
      ...(sectionSpec.actions !== undefined && { actions: sectionSpec.actions }),
    };
  });

  const sections = baseSections.map((section, index) => {
    const sectionSpec = screen.layout.sections[index];
    return sectionSpec === undefined
      ? section
      : withSectionPresentation(section, sectionSpec, translate);
  });
  const idValue = values["id"];
  const id = typeof idValue === "string" ? idValue : null;

  return {
    screenId: screen.id,
    entityName: screen.entity,
    id,
    sections,
    ...(screen.slots && { slots: screen.slots }),
  };
}

function resolveDeclaredRefTarget(
  normalized: NormalizedEditField,
  fieldDef: EntityFieldDef,
  featureName: string,
) {
  return normalized.refEntity !== undefined && fieldDef.type === "text"
    ? parseRefTarget(normalized.refEntity, featureName)
    : undefined;
}

function isReadOnlyByMode(
  mode: EditFormMode | undefined,
  excludedFields: ReadonlySet<string>,
  field: string,
): boolean {
  return mode === "update" && excludedFields.has(field);
}

function declaredSpanAndRenderer(
  normalized: NormalizedEditField,
): Pick<EditFieldViewModel, "span" | "renderer"> {
  return {
    ...(normalized.span !== undefined && { span: normalized.span }),
    ...(normalized.renderer !== undefined && { renderer: normalized.renderer }),
  };
}

function withSectionPresentation(
  section: EditSectionViewModel,
  spec: EditSectionSpec,
  translate: Translate,
): EditSectionViewModel {
  return {
    ...section,
    ...(spec.tabLabel !== undefined && { tabLabel: translate(spec.tabLabel) }),
    ...(spec.after !== undefined && { after: spec.after }),
    ...(spec.hideOnNarrow === true && { hideOnNarrow: true as const }),
    ...(spec.showOnNarrowOnly === true && { showOnNarrowOnly: true as const }),
    ...(spec.titleOnNarrow === false && { titleOnNarrow: false as const }),
    ...(spec.width !== undefined && { width: spec.width }),
    ...(spec.stackWithPrevious === true && { stackWithPrevious: true as const }),
  };
}

// Resolves a FieldCondition against the current row values.
// `undefined` means "not declared" — caller substitutes the default.
function evalCondition<TValues extends Readonly<Record<string, unknown>>>(
  condition: FieldCondition | undefined,
  fallback: boolean,
  values: TValues,
): boolean {
  if (condition === undefined) return fallback;
  return evalFieldCondition(condition, values);
}
