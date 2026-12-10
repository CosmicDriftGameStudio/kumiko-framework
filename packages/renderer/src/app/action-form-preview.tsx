import type {
  ActionFormPreview,
  ActionFormPreviewBanner,
  ActionFormScreenDefinition,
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
import { type ReactNode, useEffect, useMemo, useState } from "react";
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
import {
  ActionFormFacts,
  type ResolvedSuccessLink,
  resolveSuccessFacts,
} from "./action-form-support.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { useNav } from "./nav.tsx";
import { serverText } from "./projection-detail-guidance-data.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { resolveSuccessLinks } from "./screen-shared.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

type FormValueMap = Readonly<Record<string, unknown>>;

/** Present means the submit is blocked. */
export type PreviewSubmitGate = { readonly reason?: string };

const PREVIEW_BANNER_VARIANT = { info: "info", warn: "warning", danger: "error" } as const;
const PREVIEW_BANNER_TONES = ["info", "warn", "danger"] as const;

function readBanner(data: unknown, field: string | undefined): ActionFormPreviewBanner | undefined {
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

/** Fields the user cannot fill right now: hidden or read-only by their layout condition, or excluded from the write. */
function fieldsOutOfReach(
  sections: readonly EditSectionSpec[] | undefined,
  writeExcluded: readonly string[] | undefined,
  values: FormValueMap,
): ReadonlySet<string> {
  const out = new Set(writeExcluded);
  for (const section of sections ?? []) {
    if (!isFieldsEditSection(section)) continue;
    for (const spec of sectionFieldSpecs(section)) {
      const { field, visible, readOnly } = normalizeEditField(spec);
      const hidden = visible !== undefined && !evalFieldCondition(visible, values);
      const locked = readOnly !== undefined && evalFieldCondition(readOnly, values);
      if (hidden || locked) out.add(field);
    }
  }
  return out;
}

/** Required fields of the payload that are still empty and that the user can fill: the query would only answer a validation error. */
function missingRequired(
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
    ...(column.options !== undefined && selectOptionMaps(column.options, translate)),
    sortable: false,
    // A preview has no column header on a phone card; a bare amount there says nothing.
    cardLabel: true,
    ...(column.emphasize === true && { cardTotal: true }),
    ...(column.hideZeroOnCard === true && { cardHideZero: true }),
    ...(column.multiline === true && { multiline: true }),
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

export type SubmitStyle = NonNullable<ActionFormScreenDefinition["submitStyle"]>;

function isSubmitStyle(value: unknown): value is SubmitStyle {
  return value === "primary" || value === "danger";
}

function usePreviewSubmitStyle(input: {
  readonly data: unknown;
  readonly preview: ActionFormPreview;
  readonly unavailable: boolean;
  readonly onSubmitStyle: ((style: SubmitStyle | undefined) => void) | undefined;
}): void {
  const { data, preview, unavailable, onSubmitStyle } = input;
  const raw =
    preview.submitStyleField === undefined ? undefined : propertyOf(data, preview.submitStyleField);
  const style = unavailable || !isSubmitStyle(raw) ? undefined : raw;
  useEffect(() => {
    onSubmitStyle?.(style);
    return () => onSubmitStyle?.(undefined);
  }, [style, onSubmitStyle]);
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

function bannerTitle(banner: ActionFormPreviewBanner, translate: Translate): string | undefined {
  if (banner.title === undefined && banner.titleI18nKey === undefined) return undefined;
  return serverText(
    translate,
    banner.title ?? banner.titleI18nKey ?? "",
    banner.titleI18nKey,
    banner.params,
  );
}

function PreviewBannerView({
  banner,
  action,
  translate,
}: {
  readonly banner: ActionFormPreviewBanner;
  readonly action: ResolvedSuccessLink | undefined;
  readonly translate: Translate;
}): ReactNode {
  const { Banner, Link } = usePrimitives();
  const title = bannerTitle(banner, translate);
  return (
    <Banner
      variant={PREVIEW_BANNER_VARIANT[banner.tone ?? "info"]}
      {...(title !== undefined && { title, titleTestId: "action-form-preview-banner-title" })}
      {...(action !== undefined && {
        actions: (
          // A new tab, because leaving the form would throw away what the user typed.
          <Link
            href={action.href}
            target="_blank"
            className="underline"
            testId="action-form-preview-banner-action"
          >
            {action.label}
          </Link>
        ),
      })}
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
    <Banner
      variant={banner.tone === undefined ? "assist" : PREVIEW_BANNER_VARIANT[banner.tone]}
      icon={banner.icon ?? "sparkles"}
      density="compact"
      testId="action-form-preview-assist"
    >
      {bannerText(banner, translate)}
    </Banner>
  );
}

// ponytail: values render as plain strings here, so column formats (money, number, date, file) do not apply with display "list".
/** A list as name/value rows: two columns are name and value; with three, the first is a type shown before the name ("Postgres · Portal"). */
function previewKeyValueRows(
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
function previewListIsShown(
  preview: ActionFormPreview,
  rowCount: number,
  hasFacts: boolean,
): boolean {
  if (preview.list === undefined) return false;
  const { emptyText } = preview.list;
  return rowCount > 0 || typeof emptyText === "string" || (!hasFacts && emptyText !== false);
}

function PreviewListView({
  preview,
  data,
  hasFacts,
  translate,
}: {
  readonly preview: ActionFormPreview;
  readonly data: unknown;
  readonly hasFacts: boolean;
  readonly translate: Translate;
}): ReactNode {
  const { DataTable, KeyValueList, Text } = usePrimitives();
  const columns = useMemo(() => previewColumns(preview, translate), [preview, translate]);
  const rows = useMemo(
    () => (preview.list === undefined ? [] : previewRows(data, preview.list.field)),
    [preview.list, data],
  );
  const footerRows = useMemo(
    () => previewFooterRows(preview, data, translate),
    [preview, data, translate],
  );
  const asList = preview.display === "list";
  const keyValueRows = useMemo(
    () => (asList ? previewKeyValueRows(preview, rows, translate) : []),
    [asList, preview, rows, translate],
  );
  const emptyText = preview.list?.emptyText;
  if (!previewListIsShown(preview, rows.length, hasFacts)) return null;
  const emptyStateText =
    typeof emptyText === "string"
      ? serverText(translate, emptyText, emptyText, undefined)
      : undefined;
  const emptyNote =
    emptyStateText === undefined ? undefined : (
      <Text testId="action-form-preview-empty">{emptyStateText}</Text>
    );
  if (asList) {
    if (keyValueRows.length > 0) return <KeyValueList valueAlign="start" rows={keyValueRows} />;
    return emptyNote ?? null;
  }
  return (
    <DataTable
      columns={columns}
      rows={rows}
      screenPadding={false}
      {...(preview.list?.showHeader === false && { showHeader: false as const })}
      {...(emptyNote !== undefined && { emptyState: emptyNote })}
      {...(rows.length > 0 && footerRows.length > 0 && { footerRows })}
    />
  );
}

function PreviewResultView({
  preview,
  schema,
  data,
  translate,
  locale,
}: {
  readonly preview: ActionFormPreview;
  /** Needed to resolve `bannerAction`; without it the banner has no link. */
  readonly schema?: FeatureSchema;
  readonly data: unknown;
  readonly translate: Translate;
  readonly locale: string;
}): ReactNode {
  const { Grid, Section } = usePrimitives();
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const facts = useMemo(
    () => resolveSuccessFacts(preview.facts, data, translate, locale),
    [preview.facts, data, translate, locale],
  );
  const banner = useMemo(() => readBanner(data, preview.bannerField), [data, preview.bannerField]);
  const assist = useMemo(() => readBanner(data, preview.assistField), [data, preview.assistField]);
  const bannerAction = useMemo(
    () =>
      preview.bannerAction === undefined || schema === undefined
        ? undefined
        : resolveSuccessLinks([preview.bannerAction], data, schema, appFeatures, nav, translate)[0],
    [preview.bannerAction, data, schema, appFeatures, nav, translate],
  );
  const asList = preview.display === "list";
  const title = previewTitle(data, preview, translate);
  return (
    // Siblings of the form's sections (also with preview.section), so a Section never nests in another. The banner stands above the heading: it is the verdict the facts below explain.
    <>
      {banner !== undefined && (
        <PreviewBannerView
          banner={banner}
          action={banner.showAction === true ? bannerAction : undefined}
          translate={translate}
        />
      )}
      <Section testId="action-form-preview" {...(title !== undefined && { title })}>
        <Grid columns={1}>
          <ActionFormFacts
            facts={facts}
            testIdPrefix="action-form-preview-fact"
            tiles={!asList}
            nameValueOnly={asList}
          />
          <PreviewListView
            preview={preview}
            data={data}
            hasFacts={facts.length > 0}
            translate={translate}
          />
          {assist !== undefined && <PreviewAssistView banner={assist} translate={translate} />}
        </Grid>
      </Section>
    </>
  );
}

/** Shows what the submit would do, from a query over the live form values. A failed query is a hint only. */
export function ActionFormPreviewPanel({
  preview,
  schema,
  fields,
  layoutSections,
  writeExcludedFields,
  values,
  translate,
  locale,
  onSubmitGate,
  onSubmitLabel,
  onSubmitStyle,
  reloadCount = 0,
  concealed = false,
}: {
  /** Each increment reloads the query once, e.g. after a write the preview describes. */
  readonly reloadCount?: number;
  /** Renders nothing but keeps querying and reporting the submit gate, e.g. under a success box the reloaded answer would contradict. */
  readonly concealed?: boolean;
  /** Reports the look from `submitStyleField`; undefined while the preview is incomplete or failed or the value is unknown. */
  readonly onSubmitStyle?: (style: SubmitStyle | undefined) => void;
  /** The form's layout; a required field its condition hides or locks does not hold the preview back. */
  readonly layoutSections?: readonly EditSectionSpec[];
  readonly writeExcludedFields?: readonly string[];
  readonly onSubmitGate?: (gate: PreviewSubmitGate | undefined) => void;
  /** Reports the label from `submitLabelField`; undefined while the preview is incomplete or failed. */
  readonly onSubmitLabel?: (label: string | undefined) => void;
  readonly preview: ActionFormPreview;
  /** Needed to resolve `bannerAction`; without it the banner has no link. */
  readonly schema?: FeatureSchema;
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
  const outOfReach = fieldsOutOfReach(layoutSections, writeExcludedFields, values);
  const incomplete = missingRequired(payload, fieldNames, fields, outOfReach);
  const query = useQuery<unknown>(preview.query, payload, { enabled: !incomplete });
  // query.data keeps the previous values' answer until the new one settles, so a gate read in
  // that window could unlock the submit for values the server would block. A failed query stays a
  // hint only; the write handler enforces the rule.
  const [handledReloadCount, setHandledReloadCount] = useState(reloadCount);
  const reloadPending = reloadCount !== handledReloadCount;
  const { refetch } = query;
  useEffect(() => {
    // skip: no reload requested, or no query ran for an incomplete form
    if (!reloadPending || incomplete) return;
    // A throwing dispatcher rejects refetch; the gate must open anyway and the preview stays a hint.
    void refetch()
      .catch(() => {})
      .finally(() => setHandledReloadCount(reloadCount));
  }, [reloadPending, incomplete, refetch, reloadCount]);
  const answerPending = liveSerialized !== serialized || query.loading || reloadPending;
  const gate = useMemo(() => {
    if (incomplete) {
      const locked = preview.lockedWhileIncomplete;
      if (locked === undefined) return undefined;
      return locked === true ? {} : { reason: locked.reasonI18nKey };
    }
    if (query.error !== null) return undefined;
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
  usePreviewSubmitStyle({
    data: query.data,
    preview,
    unavailable: incomplete || query.error !== null,
    onSubmitStyle,
  });

  if (concealed) return null;
  if (incomplete) {
    const locked = preview.lockedWhileIncomplete;
    if (locked === undefined || locked === true) return null;
    return (
      <Banner variant="info" testId="action-form-preview-locked">
        {translate(locked.reasonI18nKey)}
      </Banner>
    );
  }
  if (query.error !== null) {
    return (
      <Banner variant="warning" testId="action-form-preview-error">
        {dispatcherErrorText(query.error, translate)}
      </Banner>
    );
  }
  if (query.data === null) return query.loading ? <QueryLoadingBanner /> : null;
  return (
    <PreviewResultView
      preview={preview}
      schema={schema}
      data={query.data}
      translate={translate}
      locale={locale}
    />
  );
}
