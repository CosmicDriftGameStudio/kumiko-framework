import type {
  ActionFormPreview,
  ActionFormPreviewBanner,
  ActionFormScreenDefinition,
  EditSectionSpec,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { isOneOf, isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Translate } from "../headless/index.ts";
import { REFERENCE_SEARCH_DEBOUNCE_MS } from "../hooks/reference-limits.ts";
import { useDebouncedValue } from "../hooks/use-debounced-value.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useInsideDrawer } from "../inside-drawer.ts";
import { usePrimitives } from "../primitives.tsx";
import {
  fieldsOutOfReach,
  missingRequired,
  pickPayload,
  previewColumns,
  previewFooterRows,
  previewKeyValueRows,
  previewListIsShown,
  previewRows,
  readBanner,
  readSubmitGate,
  readText,
} from "./action-form-preview-data.ts";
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
import { resolveSuccessLinks } from "./redirect-navigation.ts";
import { dispatcherErrorText } from "./write-failed-error.ts";

type FormValueMap = Readonly<Record<string, unknown>>;

/** Present means the submit is blocked. */
export type PreviewSubmitGate = { readonly reason?: string };

const PREVIEW_BANNER_VARIANT = { info: "info", warn: "warning", danger: "error" } as const;

/** Hands a value to the host, and takes it back before the next one and on unmount. */
function useReportedToHost<Value>(
  value: Value | undefined,
  report: ((value: Value | undefined) => void) | undefined,
): void {
  useEffect(() => {
    report?.(value);
    return () => report?.(undefined);
  }, [value, report]);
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
  if (preview.placement === "docked") {
    return {
      belowSections: (values) => <DockedPreview>{renderPreview(values)}</DockedPreview>,
    };
  }
  return preview.placement === "beforeFields"
    ? { aboveSections: renderPreview }
    : { belowSections: renderPreview };
}

/** A platform whose form does not scroll in the DOM provides its own dock here. */
export const FormDockContext = createContext<
  ComponentType<{ readonly children: ReactNode }> | undefined
>(undefined);

function DockedPreview({ children }: { readonly children: ReactNode }): ReactNode {
  const Dock = useContext(FormDockContext) ?? StickyDock;
  return <Dock>{children}</Dock>;
}

// Sticky keeps its own room in the scroll flow, so the last field still scrolls clear above it.
function StickyDock({ children }: { readonly children: ReactNode }): ReactNode {
  const { Card } = usePrimitives();
  // A drawer is painted in the card colour, a screen in the page colour.
  const surface = useInsideDrawer()
    ? "bg-card shadow-[0_1.25rem_0_var(--color-card)]"
    : "bg-background shadow-[0_1.25rem_0_var(--color-background)]";
  return (
    <Card
      options={{ framed: false, padded: false }}
      // The shadow paints over the scroll area's bottom inset, where the list would show through.
      className={`sticky bottom-0 z-10 mt-auto! mb-0! shrink-0 ${surface}`}
      testId="action-form-preview-dock"
    >
      {children}
    </Card>
  );
}

export type SubmitStyle = NonNullable<ActionFormScreenDefinition["submitStyle"]>;

const SUBMIT_STYLES = ["primary", "danger"] as const satisfies readonly SubmitStyle[];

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
  // A preview that declares only a banner draws no empty section under it.
  const bannerOnly =
    title === undefined &&
    preview.facts === undefined &&
    preview.list === undefined &&
    preview.assistField === undefined;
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
      {bannerOnly ? null : (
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
      )}
    </>
  );
}

function parsePayload(serialized: string): FormValueMap {
  const parsed: unknown = JSON.parse(serialized);
  return isPlainObject(parsed) ? parsed : {};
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
  useReportedToHost(gate, onSubmitGate);
  // An incomplete or failed preview reports neither a label nor a style.
  const unavailable = incomplete || query.error !== null;
  const dynamicLabel = unavailable ? undefined : readText(query.data, preview.submitLabelField);
  useReportedToHost(
    dynamicLabel === undefined
      ? undefined
      : serverText(translate, dynamicLabel, dynamicLabel, undefined),
    onSubmitLabel,
  );
  const style =
    unavailable || preview.submitStyleField === undefined
      ? undefined
      : propertyOf(query.data, preview.submitStyleField);
  useReportedToHost(isOneOf(SUBMIT_STYLES, style) ? style : undefined, onSubmitStyle);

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
