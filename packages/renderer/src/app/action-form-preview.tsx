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
      {serverText(translate, banner.text ?? banner.i18nKey ?? "", banner.i18nKey, banner.params)}
    </Banner>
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
}: {
  readonly onSubmitGate?: (gate: PreviewSubmitGate | undefined) => void;
  readonly preview: ActionFormPreview;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly values: FormValueMap;
  readonly translate: Translate;
  readonly locale: string;
}): ReactNode {
  const { Banner, DataTable, Grid, Section } = usePrimitives();
  const fieldNames = useMemo(() => preview.fields ?? Object.keys(fields), [preview.fields, fields]);
  const serialized = useDebouncedValue(
    JSON.stringify(pickPayload(values, fieldNames)),
    REFERENCE_SEARCH_DEBOUNCE_MS,
  );
  const payload = useMemo(() => parsePayload(serialized), [serialized]);
  const incomplete = missingRequired(payload, fieldNames, fields);
  const query = useQuery<unknown>(preview.query, payload, { enabled: !incomplete });

  const facts = useMemo(
    () => resolveSuccessFacts(preview.facts, query.data, translate, locale),
    [preview.facts, query.data, translate, locale],
  );
  const columns = useMemo(() => previewColumns(preview, translate), [preview, translate]);
  const rows = useMemo(
    () => (preview.list === undefined ? [] : previewRows(query.data, preview.list.field)),
    [preview.list, query.data],
  );

  const footerRows = useMemo(
    () => previewFooterRows(preview, query.data, translate),
    [preview, query.data, translate],
  );

  const banner = useMemo(
    () => readBanner(query.data, preview.bannerField),
    [query.data, preview.bannerField],
  );
  const gate = useMemo(
    () => (incomplete || query.error !== null ? undefined : readSubmitGate(query.data, preview)),
    [incomplete, query.error, query.data, preview],
  );
  useReportedSubmitGate(gate, onSubmitGate);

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
    // A sibling of the form's sections (also with preview.section), so a Section never nests in another.
    <Section
      testId="action-form-preview"
      {...(preview.title !== undefined && { title: translate(preview.title) })}
    >
      <Grid columns={1}>
        {banner !== undefined && <PreviewBannerView banner={banner} translate={translate} />}
        <ActionFormFacts facts={facts} testIdPrefix="action-form-preview-fact" tiles />
        {preview.list !== undefined && (rows.length > 0 || facts.length === 0) && (
          <DataTable
            columns={columns}
            rows={rows}
            screenPadding={false}
            {...(rows.length > 0 && footerRows.length > 0 && { footerRows })}
          />
        )}
      </Grid>
    </Section>
  );
}
