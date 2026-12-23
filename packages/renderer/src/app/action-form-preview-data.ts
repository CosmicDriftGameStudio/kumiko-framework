import type {
  ActionFormPreview,
  ActionFormPreviewBanner,
  EditSectionSpec,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  evalFieldCondition,
  isFieldsEditSection,
  normalizeEditField,
  sectionFieldSpecs,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { NAV_ICON_KEYS } from "@cosmicdrift/kumiko-types/nav-icon";
import { isOneOf, isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { DataTableFooterRow } from "../data-table-view-types.ts";
import {
  isCurrencyOnlyMoney,
  type ListColumnViewModel,
  type ListRowViewModel,
  type Translate,
} from "../headless/index.ts";
import type { PreviewSubmitGate } from "./action-form-preview.tsx";
import { serverText } from "./projection-detail-guidance-data.ts";

type FormValueMap = Readonly<Record<string, unknown>>;

const PREVIEW_BANNER_TONES = ["info", "warn", "danger"] as const;

export function readBanner(
  data: unknown,
  field: string | undefined,
): ActionFormPreviewBanner | undefined {
  const raw = field === undefined ? undefined : propertyOf(data, field);
  if (!isPlainObject(raw)) return undefined;
  const { tone, text, i18nKey, params, title, titleI18nKey, icon } = raw;
  const hasText = typeof text === "string" || typeof i18nKey === "string";
  if (!hasText) return undefined;
  return {
    ...(isOneOf(PREVIEW_BANNER_TONES, tone) && { tone }),
    ...(isOneOf(NAV_ICON_KEYS, icon) && { icon }),
    ...(raw["showAction"] === true && { showAction: true as const }),
    ...(typeof title === "string" && { title }),
    ...(typeof titleI18nKey === "string" && { titleI18nKey }),
    ...(typeof text === "string" && { text }),
    ...(typeof i18nKey === "string" && { i18nKey }),
    ...(isPlainObject(params) && { params: readBannerParams(params) }),
  };
}

function readBannerParams(params: Record<string, unknown>): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string | number] =>
        typeof entry[1] === "string" || typeof entry[1] === "number",
    ),
  );
}

export function readSubmitGate(
  data: unknown,
  preview: ActionFormPreview,
): PreviewSubmitGate | undefined {
  if (preview.submitDisabledField === undefined) return undefined;
  if (propertyOf(data, preview.submitDisabledField) !== true) return undefined;
  const reason =
    preview.submitDisabledReasonField === undefined
      ? undefined
      : propertyOf(data, preview.submitDisabledReasonField);
  return { ...(typeof reason === "string" && reason !== "" && { reason }) };
}

export function readText(data: unknown, field: string | undefined): string | undefined {
  const raw = field === undefined ? undefined : propertyOf(data, field);
  return typeof raw === "string" && raw !== "" ? raw : undefined;
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0) ||
    isCurrencyOnlyMoney(value)
  );
}

/** Empty optional fields stay out: an untouched date input holds "", which a query schema rejects instead of reading it as absent. */
export function pickPayload(values: FormValueMap, fieldNames: readonly string[]): FormValueMap {
  return Object.fromEntries(
    fieldNames
      .filter((name) => Object.hasOwn(values, name) && !isEmptyValue(values[name]))
      .map((name) => [name, values[name]]),
  );
}

/** Fields the user cannot fill right now: hidden or read-only by their layout condition, or excluded from the write. */
export function fieldsOutOfReach(
  sections: readonly EditSectionSpec[] | undefined,
  writeExcluded: readonly string[] | undefined,
  values: FormValueMap,
): ReadonlySet<string> {
  const blocked = (sections ?? [])
    .filter(isFieldsEditSection)
    .flatMap((section) => sectionFieldSpecs(section))
    .map((spec) => normalizeEditField(spec))
    .filter(
      ({ visible, readOnly }) =>
        (visible !== undefined && !evalFieldCondition(visible, values)) ||
        (readOnly !== undefined && evalFieldCondition(readOnly, values)),
    );
  return new Set([...(writeExcluded ?? []), ...blocked.map(({ field }) => field)]);
}

/** Required fields of the payload that are still empty and that the user can fill: the query would only answer a validation error. */
export function missingRequired(
  payload: FormValueMap,
  fieldNames: readonly string[],
  fields: Readonly<Record<string, unknown>>,
  outOfReach: ReadonlySet<string>,
): boolean {
  return fieldNames.some(
    (name) =>
      !outOfReach.has(name) &&
      propertyOf(fields[name], "required") === true &&
      isEmptyValue(payload[name]),
  );
}

export function parsePayload(serialized: string): FormValueMap {
  const parsed: unknown = JSON.parse(serialized);
  return isPlainObject(parsed) ? parsed : {};
}

export function previewRows(data: unknown, listField: string): readonly ListRowViewModel[] {
  const entries = propertyOf(data, listField);
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry, index) =>
    isPlainObject(entry) ? [{ id: String(index), values: entry }] : [],
  );
}

type ActionFormPreviewListColumn = NonNullable<ActionFormPreview["list"]>["columns"][number];

function selectOptionMaps(
  options: NonNullable<ActionFormPreviewListColumn["options"]>,
  translate: Translate,
): Pick<ListColumnViewModel, "optionLabels" | "optionTones"> {
  const tones = options.flatMap((option) =>
    option.tone === undefined ? [] : [[option.value, option.tone] as const],
  );
  return {
    optionLabels: Object.fromEntries(
      options.map((option) => [option.value, translate(option.label)]),
    ),
    ...(tones.length > 0 && { optionTones: Object.fromEntries(tones) }),
  };
}

export function previewColumns(
  preview: ActionFormPreview,
  translate: Translate,
): readonly ListColumnViewModel[] {
  return (preview.list?.columns ?? []).map((column) => ({
    field: column.field,
    label: translate(column.label),
    ...(column.type === "file"
      ? { type: "text", fileDisplay: { kind: "file" } }
      : { type: column.type ?? "text" }),
    ...(column.options !== undefined && selectOptionMaps(column.options, translate)),
    sortable: false,
    // A preview has no column header on a phone card; a bare amount there says nothing.
    cardLabel: true,
    ...(column.emphasize === true && { cardTotal: true }),
    ...(column.hideZeroOnCard === true && { cardHideZero: true }),
    ...(column.multiline === true && { multiline: true }),
  }));
}

export function previewFooterRows(
  preview: ActionFormPreview,
  data: unknown,
  translate: Translate,
): readonly DataTableFooterRow[] {
  return (preview.list?.footer ?? []).map((row, index) => ({
    key: String(index),
    label: translate(row.label),
    values: Object.fromEntries(
      Object.entries(row.cells).flatMap(([columnField, resultField]) => {
        const value = propertyOf(data, resultField);
        return value === undefined ? [] : [[columnField, value]];
      }),
    ),
    ...(row.emphasize === true && { emphasize: true }),
  }));
}

// ponytail: values render as plain strings here, so column formats (money, number, date, file) do not apply with display "list".
/** A list as name/value rows: two columns are name and value; with three, the first is a type shown before the name ("Postgres · Portal"). */
export function previewKeyValueRows(
  preview: ActionFormPreview,
  rows: readonly ListRowViewModel[],
  translate: Translate,
): readonly { readonly key: string; readonly label: string; readonly value: string }[] {
  const columns = preview.list?.columns ?? [];
  const [typeColumn, nameColumn, valueColumn] =
    columns.length === 3 ? columns : [undefined, ...columns];
  if (nameColumn === undefined || valueColumn === undefined) return [];
  // Name and type are i18n keys or literals, like titleField: an untranslated key falls back to itself.
  const textOf = (row: ListRowViewModel, field: string): string => {
    const raw = String(row.values[field] ?? "");
    return serverText(translate, raw, raw, undefined);
  };
  return rows.map((row) => ({
    key: row.id,
    label:
      typeColumn === undefined
        ? textOf(row, nameColumn.field)
        : `${textOf(row, typeColumn.field)} · ${textOf(row, nameColumn.field)}`,
    value: String(row.values[valueColumn.field] ?? ""),
  }));
}

// An empty list stays hidden next to facts unless it carries its own empty text.
export function previewListIsShown(
  preview: ActionFormPreview,
  rowCount: number,
  hasFacts: boolean,
): boolean {
  if (preview.list === undefined) return false;
  const { emptyText } = preview.list;
  return rowCount > 0 || typeof emptyText === "string" || (!hasFacts && emptyText !== false);
}
