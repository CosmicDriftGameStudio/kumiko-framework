import type {
  ActionFormPreview,
  ActionFormPreviewBanner,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect, useMemo } from "react";
import type { DataTableFooterRow } from "../data-table-view-types.ts";
import {
  isCurrencyOnlyMoney,
  type ListColumnViewModel,
  type ListRowViewModel,
  type Translate,
} from "../headless/index.ts";
import { REFERENCE_SEARCH_DEBOUNCE_MS } from "../hooks/reference-limits.ts";
import { useDebouncedValue } from "../hooks/use-debounced-value.ts";
import { useQuery } from "../hooks/use-query.ts";
import { usePrimitives } from "../primitives.tsx";
import { ActionFormFacts, resolveSuccessFacts } from "./action-form-support.tsx";
import { serverText } from "./projection-detail-guidance-data.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

type FormValueMap = Readonly<Record<string, unknown>>;

/** Present means the submit is blocked. */
export type PreviewSubmitGate = { readonly reason?: string };

const PREVIEW_BANNER_VARIANT = { info: "info", warn: "warning", danger: "error" } as const;

function readBanner(data: unknown, field: string | undefined): ActionFormPreviewBanner | undefined {
  const raw = field === undefined ? undefined : propertyOf(data, field);
  if (!isPlainObject(raw)) return undefined;
  const { tone, text, i18nKey, params } = raw;
  const hasText = typeof text === "string" || typeof i18nKey === "string";
  if (!hasText) return undefined;
  return {
    ...(tone === "info" || tone === "warn" || tone === "danger" ? { tone } : {}),
    ...(typeof text === "string" && { text }),
    ...(typeof i18nKey === "string" && { i18nKey }),
    ...(isPlainObject(params) && {
      params: Object.fromEntries(
        Object.entries(params).filter(
          (entry): entry is [string, string | number] =>
            typeof entry[1] === "string" || typeof entry[1] === "number",
        ),
      ),
    }),
  };
}

function readSubmitGate(data: unknown, preview: ActionFormPreview): PreviewSubmitGate | undefined {
  if (preview.submitDisabledField === undefined) return undefined;
  if (propertyOf(data, preview.submitDisabledField) !== true) return undefined;
  const reason =
    preview.submitDisabledReasonField === undefined
      ? undefined
      : propertyOf(data, preview.submitDisabledReasonField);
  return { ...(typeof reason === "string" && reason !== "" && { reason }) };
}

function readText(data: unknown, field: string | undefined): string | undefined {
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
function pickPayload(values: FormValueMap, fieldNames: readonly string[]): FormValueMap {
  const payload: Record<string, unknown> = {};
  for (const name of fieldNames) {
    if (Object.hasOwn(values, name) && !isEmptyValue(values[name])) payload[name] = values[name];
  }
  return payload;
}

/** Required fields of the payload that are still empty: the query would only answer a validation error. */
function missingRequired(
  payload: FormValueMap,
  fieldNames: readonly string[],
  fields: Readonly<Record<string, unknown>>,
): boolean {
  return fieldNames.some(
    (name) => propertyOf(fields[name], "required") === true && isEmptyValue(payload[name]),
  );
}

function parsePayload(serialized: string): FormValueMap {
  const parsed: unknown = JSON.parse(serialized);
  return isPlainObject(parsed) ? parsed : {};
}

function previewRows(data: unknown, listField: string): readonly ListRowViewModel[] {
  const entries = propertyOf(data, listField);
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry, index) =>
    isPlainObject(entry) ? [{ id: String(index), values: entry }] : [],
  );
}

function previewColumns(
  preview: ActionFormPreview,
  translate: Translate,
): readonly ListColumnViewModel[] {
  return (preview.list?.columns ?? []).map((column) => ({
    field: column.field,
    label: translate(column.label),
    ...(column.type === "file"
      ? { type: "text", fileDisplay: { kind: "file" } }
      : { type: column.type ?? "text" }),
    sortable: false,
    // A preview has no column header on a phone card; a bare amount there says nothing.
    cardLabel: true,
    ...(column.emphasize === true && { cardTotal: true }),
    ...(column.hideZeroOnCard === true && { cardHideZero: true }),
  }));
}

function previewFooterRows(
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

function useReportedSubmitGate(
  gate: PreviewSubmitGate | undefined,
  onSubmitGate: ((gate: PreviewSubmitGate | undefined) => void) | undefined,
): void {
  useEffect(() => {
    onSubmitGate?.(gate);
    return () => onSubmitGate?.(undefined);
  }, [gate, onSubmitGate]);
}

function useReportedSubmitLabel(
  label: string | undefined,
  onSubmitLabel: ((label: string | undefined) => void) | undefined,
): void {
  useEffect(() => {
    onSubmitLabel?.(label);
    return () => onSubmitLabel?.(undefined);
  }, [label, onSubmitLabel]);
}

/** Where the preview mounts in the form: after its named section, above all sections, or below them. */
export function previewSlotProps(
  preview: ActionFormPreview,
  renderPreview: (values: FormValueMap) => ReactNode,
): {
  readonly afterSection?: (sectionId: string, values: FormValueMap) => ReactNode;
  readonly aboveSections?: (values: FormValueMap) => ReactNode;
  readonly belowSections?: (values: FormValueMap) => ReactNode;
} {
  if (preview.section !== undefined) {
    return {
      afterSection: (sectionId, values) =>
        sectionId === preview.section ? renderPreview(values) : undefined,
    };
  }
  return preview.placement === "beforeFields"
    ? { aboveSections: renderPreview }
    : { belowSections: renderPreview };
}

function usePreviewSubmitLabel(input: {
  readonly data: unknown;
  readonly preview: ActionFormPreview;
  readonly unavailable: boolean;
  readonly translate: Translate;
  readonly onSubmitLabel: ((label: string | undefined) => void) | undefined;
}): void {
  const { data, preview, unavailable, translate, onSubmitLabel } = input;
  const dynamic = readText(data, preview.submitLabelField);
  const label =
    unavailable || dynamic === undefined
      ? undefined
      : serverText(translate, dynamic, dynamic, undefined);
  useReportedSubmitLabel(label, onSubmitLabel);
}

function previewTitle(
  data: unknown,
  preview: ActionFormPreview,
  translate: Translate,
): string | undefined {
  const dynamic = readText(data, preview.titleField);
  if (dynamic !== undefined) return serverText(translate, dynamic, dynamic, undefined);
  return preview.title === undefined ? undefined : translate(preview.title);
}

function bannerText(banner: ActionFormPreviewBanner, translate: Translate): string {
  return serverText(translate, banner.text ?? banner.i18nKey ?? "", banner.i18nKey, banner.params);
}

function PreviewBannerView({
  banner,
  translate,
}: {
  readonly banner: ActionFormPreviewBanner;
  readonly translate: Translate;
}): ReactNode {
  const { Banner } = usePrimitives();
  return (
    <Banner
      variant={PREVIEW_BANNER_VARIANT[banner.tone ?? "info"]}
      testId="action-form-preview-banner"
    >
      {bannerText(banner, translate)}
    </Banner>
  );
}

/** Dynamic counterpart of the form's `infoBand`: same assist look, text from the query. */
function PreviewAssistView({
  banner,
  translate,
}: {
  readonly banner: ActionFormPreviewBanner;
  readonly translate: Translate;
}): ReactNode {
  const { Banner } = usePrimitives();
  return (
    <Banner variant="assist" icon="sparkles" density="compact" testId="action-form-preview-assist">
      {bannerText(banner, translate)}
    </Banner>
  );
}

// ponytail: values render as plain strings here, so column formats (money, number, date, file) do not apply with display "list".
/** A list column pair as name/value rows: first column is the name, second the value. */
function previewKeyValueRows(
  preview: ActionFormPreview,
  rows: readonly ListRowViewModel[],
  translate: Translate,
): readonly { readonly key: string; readonly label: string; readonly value: string }[] {
  const [nameColumn, valueColumn] = preview.list?.columns ?? [];
  if (nameColumn === undefined || valueColumn === undefined) return [];
  return rows.map((row) => {
    // The name is an i18n key or a literal, like titleField: an untranslated key falls back to itself.
    const name = String(row.values[nameColumn.field] ?? "");
    return {
      key: row.id,
      label: serverText(translate, name, name, undefined),
      value: String(row.values[valueColumn.field] ?? ""),
    };
  });
}

function PreviewResultView({
  preview,
  data,
  translate,
  locale,
}: {
  readonly preview: ActionFormPreview;
  readonly data: unknown;
  readonly translate: Translate;
  readonly locale: string;
}): ReactNode {
  const { DataTable, Grid, KeyValueList, Section } = usePrimitives();
  const facts = useMemo(
    () => resolveSuccessFacts(preview.facts, data, translate, locale),
    [preview.facts, data, translate, locale],
  );
  const columns = useMemo(() => previewColumns(preview, translate), [preview, translate]);
  const rows = useMemo(
    () => (preview.list === undefined ? [] : previewRows(data, preview.list.field)),
    [preview.list, data],
  );
  const footerRows = useMemo(
    () => previewFooterRows(preview, data, translate),
    [preview, data, translate],
  );
  const banner = useMemo(() => readBanner(data, preview.bannerField), [data, preview.bannerField]);
  const assist = useMemo(() => readBanner(data, preview.assistField), [data, preview.assistField]);
  const asList = preview.display === "list";
  const keyValueRows = useMemo(
    () => (asList ? previewKeyValueRows(preview, rows, translate) : []),
    [asList, preview, rows, translate],
  );
  const title = previewTitle(data, preview, translate);
  const showsList = preview.list !== undefined && (rows.length > 0 || facts.length === 0);
  return (
    // A sibling of the form's sections (also with preview.section), so a Section never nests in another.
    <Section testId="action-form-preview" {...(title !== undefined && { title })}>
      <Grid columns={1}>
        {banner !== undefined && <PreviewBannerView banner={banner} translate={translate} />}
        <ActionFormFacts
          facts={facts}
          testIdPrefix="action-form-preview-fact"
          tiles={!asList}
          nameValueOnly={asList}
        />
        {showsList && asList && keyValueRows.length > 0 && <KeyValueList rows={keyValueRows} />}
        {showsList && !asList && (
          <DataTable
            columns={columns}
            rows={rows}
            screenPadding={false}
            {...(rows.length > 0 && footerRows.length > 0 && { footerRows })}
          />
        )}
        {assist !== undefined && <PreviewAssistView banner={assist} translate={translate} />}
      </Grid>
    </Section>
  );
}

/** Shows what the submit would do, from a query over the live form values. A failed query is a hint only. */
export function ActionFormPreviewPanel({
  preview,
  fields,
  values,
  translate,
  locale,
  onSubmitGate,
  onSubmitLabel,
}: {
  readonly onSubmitGate?: (gate: PreviewSubmitGate | undefined) => void;
  /** Reports the label from `submitLabelField`; undefined while the preview is incomplete or failed. */
  readonly onSubmitLabel?: (label: string | undefined) => void;
  readonly preview: ActionFormPreview;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly values: FormValueMap;
  readonly translate: Translate;
  readonly locale: string;
}): ReactNode {
  const { Banner } = usePrimitives();
  const fieldNames = useMemo(() => preview.fields ?? Object.keys(fields), [preview.fields, fields]);
  const liveSerialized = JSON.stringify(pickPayload(values, fieldNames));
  const serialized = useDebouncedValue(liveSerialized, REFERENCE_SEARCH_DEBOUNCE_MS);
  const payload = useMemo(() => parsePayload(serialized), [serialized]);
  const incomplete = missingRequired(payload, fieldNames, fields);
  const query = useQuery<unknown>(preview.query, payload, { enabled: !incomplete });
  // query.data keeps the previous values' answer until the new one settles, so a gate read in
  // that window could unlock the submit for values the server would block. A failed query stays a
  // hint only; the write handler enforces the rule.
  const answerPending = liveSerialized !== serialized || query.loading;
  const gate = useMemo(() => {
    if (incomplete || query.error !== null) return undefined;
    if (preview.submitDisabledField !== undefined && answerPending) return {};
    return readSubmitGate(query.data, preview);
  }, [incomplete, query.error, query.data, preview, answerPending]);
  useReportedSubmitGate(gate, onSubmitGate);
  usePreviewSubmitLabel({
    data: query.data,
    preview,
    unavailable: incomplete || query.error !== null,
    translate,
    onSubmitLabel,
  });

  if (incomplete) return null;
  if (query.error !== null) {
    return (
      <Banner variant="warning" testId="action-form-preview-error">
        {dispatcherErrorText(query.error, translate)}
      </Banner>
    );
  }
  if (query.data === null) return query.loading ? <QueryLoadingBanner /> : null;
  return (
    <PreviewResultView preview={preview} data={query.data} translate={translate} locale={locale} />
  );
}
