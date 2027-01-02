import type { EntityDefinition, ParsedRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { availableSelectOptions, parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import type { AnyFileFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { effectiveFileFieldAccept } from "@cosmicdrift/kumiko-types/file-field-accept";
import { definedProps } from "./defined-props.ts";
import { buildEmbeddedListCell } from "./embedded-list-cells.ts";
import { deriveFieldAffixHints, type NormalizedEditField } from "./field-affix-hints.ts";
import { buildOptionLabels, fieldOptionLabelKey } from "./list.ts";
import type { EditFieldViewModel, Translate } from "./types.ts";

export type EntityFieldDef = NonNullable<EntityDefinition["fields"][string]>;

export type FieldHintInput = {
  readonly fieldDef: EntityFieldDef;
  readonly normalized: NormalizedEditField;
  /** Reference metadata declared on the field spec, see EditFieldSpec.refEntity. */
  readonly declaredRefTarget: ParsedRefTarget | undefined;
  readonly values: Readonly<Record<string, unknown>>;
  readonly translate: Translate;
  readonly featureName: string;
  readonly entityName: string;
  /** Entity whose i18n keys label the field; differs for projection screens. */
  readonly textEntity: string;
  readonly defaultCurrency: string | undefined;
  readonly entityId: string | undefined;
  readonly actionFormScreenQn: string | undefined;
  readonly documentFieldNames: ReadonlySet<string>;
};

export function deriveFieldHints(input: FieldHintInput) {
  const { fieldDef, normalized } = input;
  // ponytail: "EUR" mirrors DEFAULT_CURRENCIES[0] from
  // framework/src/engine/field-helpers.ts — headless has no dependency
  // on that module, so the literal is duplicated here instead of
  // importing it just for one fallback string.
  const currency = input.defaultCurrency ?? "EUR";
  return {
    ...selectFieldHints(input),
    ...textFieldHints(fieldDef),
    ...dateFieldHints(fieldDef, input.values),
    ...numericFieldHints(fieldDef, currency),
    ...referenceFieldHints(input),
    ...fileFieldHints(input),
    ...definedProps(normalized, ["icon"]),
    ...deriveFieldAffixHints(normalized, input.translate),
    ...contextDocumentHints(input),
    ...embeddedListHints(input, currency),
  };
}

function contextDocumentHints({
  normalized,
  documentFieldNames,
}: FieldHintInput): Pick<EditFieldViewModel, "contextDocumentFields"> {
  const names = (normalized.aiAssist?.contextFields ?? []).filter((name) =>
    documentFieldNames.has(name),
  );
  return names.length > 0 ? { contextDocumentFields: names } : {};
}

function selectFieldHints({
  fieldDef,
  normalized,
  values,
  translate,
  featureName,
  textEntity,
}: FieldHintInput) {
  if (fieldDef.type !== "select" && fieldDef.type !== "multiSelect") return {};
  const options = selectableOptions(fieldDef, normalized.field, values);
  const optionLabels =
    options !== undefined
      ? buildOptionLabels(
          translate,
          (value) => fieldOptionLabelKey(featureName, textEntity, normalized.field, value),
          options,
        )
      : undefined;
  return {
    ...selectQueryHints(fieldDef),
    ...(options !== undefined && { options }),
    ...(optionLabels !== undefined && { optionLabels }),
    ...selectWidgetHints(fieldDef),
    ...optionDescriptionHints(fieldDef, translate),
  };
}

type SelectFieldDef = Extract<EntityFieldDef, { readonly type: "select" | "multiSelect" }>;

function selectQueryHints(
  fieldDef: SelectFieldDef,
): Pick<EditFieldViewModel, "selectOptionsQuery" | "selectOptionsAvailabilityQuery"> {
  const { optionsQuery, optionsAvailabilityQuery } = fieldDef;
  // A multiSelect availability query takes no payload.
  const availabilityPayload =
    fieldDef.type === "select" ? (fieldDef.optionsQueryPayload ?? {}) : {};
  return {
    ...(optionsQuery !== undefined && {
      selectOptionsQuery: { query: optionsQuery, payload: fieldDef.optionsQueryPayload ?? {} },
    }),
    ...(optionsAvailabilityQuery !== undefined && {
      selectOptionsAvailabilityQuery: {
        query: optionsAvailabilityQuery,
        payload: availabilityPayload,
      },
    }),
  };
}

// A stored value that conditionalOptions no longer allows stays listed, so the
// form shows it (flagged on submit) instead of silently dropping it.
function selectableOptions(
  fieldDef: SelectFieldDef,
  fieldName: string,
  values: Readonly<Record<string, unknown>>,
): readonly string[] | undefined {
  if (fieldDef.type === "multiSelect" || !fieldDef.conditionalOptions) return fieldDef.options;
  const available = availableSelectOptions(fieldDef, values);
  const current = values[fieldName];
  return fieldDef.options.filter((option) => available.includes(option) || option === current);
}

function selectWidgetHints(fieldDef: SelectFieldDef) {
  if (fieldDef.type === "multiSelect") {
    return definedProps(fieldDef, ["display", "columns", "maxRows"]);
  }
  // The renderer's heuristic counts options, so a filtered list would switch widgets with the discriminator.
  const display = fieldDef.display ?? (fieldDef.conditionalOptions ? "dropdown" : undefined);
  return {
    ...(display !== undefined && { display }),
    ...definedProps(fieldDef, ["radioVariant", "optionTones"]),
  };
}

function optionDescriptionHints(
  fieldDef: SelectFieldDef,
  translate: Translate,
): Pick<EditFieldViewModel, "optionDescriptions"> {
  if (fieldDef.type !== "select" || fieldDef.optionDescriptions === undefined) return {};
  const entries = Object.entries(fieldDef.optionDescriptions).flatMap(
    ([value, key]): readonly (readonly [string, string])[] =>
      key === undefined ? [] : [[value, translate(key)]],
  );
  return entries.length > 0 ? { optionDescriptions: Object.fromEntries(entries) } : {};
}

function textFieldHints(fieldDef: EntityFieldDef) {
  const prose = fieldDef.type === "text" || fieldDef.type === "longText" ? fieldDef : undefined;
  const text = fieldDef.type === "text" ? fieldDef : undefined;
  return {
    ...(prose && definedProps(prose, ["maxLength", "multiline"])),
    ...(text && definedProps(text, ["fileInput", "autoComplete", "format"])),
    ...(text?.writeOnly === true && { writeOnly: true as const }),
    ...("sensitive" in fieldDef && fieldDef.sensitive === true && { sensitive: true as const }),
  };
}

function dateFieldHints(fieldDef: EntityFieldDef, values: Readonly<Record<string, unknown>>) {
  const isDated =
    fieldDef.type === "date" ||
    fieldDef.type === "timestamp" ||
    fieldDef.type === "locatedTimestamp";
  if (!isDated) return {};
  return {
    ...(fieldDef.type === "timestamp" && fieldDef.locatedBy !== undefined && { wallClock: true }),
    ...definedProps(fieldDef, ["min", "max"]),
    ...notBeforeHint(fieldDef, values),
    ...(fieldDef.locale !== undefined && { dateLocale: fieldDef.locale }),
  };
}

// The other field's value replaces a static `min`; the server still enforces the static one.
function notBeforeHint(fieldDef: EntityFieldDef, values: Readonly<Record<string, unknown>>) {
  if (fieldDef.type !== "timestamp" || fieldDef.notBefore === undefined) return {};
  const other = values[fieldDef.notBefore];
  return typeof other === "string" && other !== "" ? { min: other } : {};
}

function numericFieldHints(fieldDef: EntityFieldDef, currency: string) {
  if (fieldDef.type === "money") return { currency };
  return fieldDef.type === "number" ? definedProps(fieldDef, ["grouping", "unit"]) : {};
}

// Declared reference metadata takes priority over fieldDef.type. It has no `multiple` or
// `optionsQuery` concept: it targets row-meta/derived fields, always single-valued.
function referenceFieldHints({
  fieldDef,
  normalized,
  declaredRefTarget,
  featureName,
}: FieldHintInput) {
  if (declaredRefTarget !== undefined) {
    return refTargetHints(declaredRefTarget, normalized.refLabelField ?? "id");
  }
  if (fieldDef.type !== "reference") return {};
  const target =
    fieldDef.entity !== undefined ? parseRefTarget(fieldDef.entity, featureName) : undefined;
  return {
    ...refTargetHints(target, fieldDef.labelField ?? "id"),
    ...(fieldDef.optionsQuery !== undefined && { refOptionsQuery: fieldDef.optionsQuery }),
    refMultiple: fieldDef.multiple ?? false,
  };
}

function refTargetHints(target: ParsedRefTarget | undefined, refLabelField: string) {
  return {
    ...(target?.entityName !== undefined && { refEntity: target.entityName }),
    ...(target?.featureName !== undefined && { refFeature: target.featureName }),
    refLabelField,
  };
}

function isFileFieldType(fieldDef: EntityFieldDef): fieldDef is AnyFileFieldDef {
  return (
    fieldDef.type === "file" ||
    fieldDef.type === "image" ||
    fieldDef.type === "files" ||
    fieldDef.type === "images"
  );
}

// entityType/fieldName travel with the upload POST so the endpoint validates against
// the right field definition.
function fileFieldHints({
  fieldDef,
  normalized,
  entityName,
  entityId,
  actionFormScreenQn,
}: FieldHintInput) {
  // The rows of an embedded field hold files too; the removed ones are listed at the field.
  if (fieldDef.type === "embedded") {
    const holdsFiles = Object.values(fieldDef.schema).some(
      (sub) => sub.type === "images" || sub.type === "files",
    );
    if (!holdsFiles || actionFormScreenQn !== undefined || entityId === undefined) return {};
    return { entityType: entityName, fieldName: normalized.field, entityId };
  }
  if (!isFileFieldType(fieldDef)) return {};
  const list = fieldDef.type === "files" || fieldDef.type === "images" ? fieldDef : undefined;
  const accept = effectiveFileFieldAccept(fieldDef);
  return {
    ...(list?.display !== undefined && { fileDisplay: list.display }),
    ...(accept !== undefined && { accept }),
    ...definedProps(fieldDef, ["maxSize"]),
    ...(list?.maxCount !== undefined && { maxCount: list.maxCount }),
    ...(actionFormScreenQn !== undefined
      ? { uploadActionForm: actionFormScreenQn }
      : { entityType: entityName }),
    fieldName: normalized.field,
    ...(entityId !== undefined && { entityId }),
    ...imageHints(fieldDef),
  };
}

function imageHints(
  fieldDef: AnyFileFieldDef,
): Pick<EditFieldViewModel, "imageVariant" | "capture"> {
  if (fieldDef.type !== "image" && fieldDef.type !== "images") return {};
  const imageVariant = Object.keys(fieldDef.variants ?? {})[0];
  return {
    ...(imageVariant !== undefined && { imageVariant }),
    ...definedProps(fieldDef, ["capture"]),
  };
}

// Only an embedded LIST (`multiple: true`) gets cell metadata; a renderer tells it apart
// from a plain embedded field by embeddedListCells, not by `type`.
function embeddedListHints(input: FieldHintInput, currency: string) {
  const { fieldDef, normalized, translate, featureName, entityName, entityId } = input;
  if (fieldDef.type !== "embedded" || fieldDef.multiple !== true) return {};
  const fieldName = normalized.field;
  const listSpec = normalized.embeddedList;
  const cellContext = { translate, featureName, entityName, fieldName, listSpec };
  const cells = Object.entries(fieldDef.schema).map(([subFieldName, subField]) =>
    buildEmbeddedListCell(subFieldName, subField, cellContext),
  );
  const holdsFiles = cells.some((cell) => cell.type === "images" || cell.type === "files");
  return {
    embeddedListCells: cells,
    ...(fieldDef.minItems !== undefined && { embeddedListMinItems: fieldDef.minItems }),
    ...(fieldDef.maxItems !== undefined && { embeddedListMaxItems: fieldDef.maxItems }),
    ...(fieldDef.derived !== undefined && { embeddedListDerived: fieldDef.derived }),
    ...(fieldDef.totals !== undefined && { embeddedListTotals: fieldDef.totals }),
    // Currency lives on the head aggregate (entity.defaultCurrency), not per
    // row — one value for the whole embedded list.
    embeddedListCurrency: currency,
    ...(listSpec?.fixedRows === true && { embeddedListFixedRows: true }),
    ...(holdsFiles && {
      embeddedListUploadTarget: {
        entityType: entityName,
        fieldName,
        ...(entityId !== undefined && { entityId }),
      },
    }),
  };
}
