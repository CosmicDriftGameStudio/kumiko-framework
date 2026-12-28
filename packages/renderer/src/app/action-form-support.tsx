import type {
  ActionFormLoad,
  ActionFormSuccessFact,
  ActionFormValueType,
  FieldTextRef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { QueryLoadOutcome } from "../context/query-hub.ts";
import { fileIdsOf } from "../file-ids-of.ts";
import {
  applyFormatSpec,
  type DispatcherError,
  type FormValues,
  formatMoneyValue,
  resolveFieldText,
  type Translate,
} from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import type { ActionFormDownload } from "./action-form-downloads.ts";
import { isMoneyValue } from "./prefill-coercion.ts";
import { QueryLoadingBanner } from "./query-state-banners.tsx";
import { useMimeFileSaver } from "./text-file-saver-context.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

export const DEFAULT_LOAD_ID_PARAM = "id";

function nonEmptyId(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  return typeof value === "number" ? String(value) : undefined;
}

/** Record id of a `load` form: the route path id, else the prefill (drawer
 *  params or in-app handoff) value under `idParam` (an assistant or a mapped
 *  navigate action names it that way) with the generic `id` as fallback, else
 *  the same two keys in the URL params. The explicitly declared key wins so a
 *  stray generic `id` (a clicked row or note) cannot redirect the load. Only
 *  the id is read from these sources, never another value. */
export function resolveActionFormRecordId(sources: {
  readonly routeEntityId: string | undefined;
  readonly prefill: Readonly<Record<string, unknown>> | undefined;
  readonly searchParams: Readonly<Record<string, string>>;
  readonly idParam: string | undefined;
}): string | undefined {
  const declaredKey = sources.idParam ?? DEFAULT_LOAD_ID_PARAM;
  return (
    nonEmptyId(sources.routeEntityId) ??
    nonEmptyId(sources.prefill?.[declaredKey]) ??
    nonEmptyId(sources.prefill?.[DEFAULT_LOAD_ID_PARAM]) ??
    nonEmptyId(sources.searchParams[declaredKey]) ??
    nonEmptyId(sources.searchParams[DEFAULT_LOAD_ID_PARAM])
  );
}

export type ActionFormLoadState =
  | { readonly status: "missing-id" }
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly error: DispatcherError }
  | { readonly status: "missing-record" }
  | {
      readonly status: "ready";
      readonly values: Readonly<Record<string, unknown>>;
      /** `summary.paramsFromLoad` picked from the raw load result. */
      readonly summaryValues: Readonly<Record<string, unknown>>;
      /** `hideForm` takes the form off the screen until the fresh record is there. */
      readonly refetch: (options?: { readonly hideForm: boolean }) => Promise<QueryLoadOutcome>;
    };

/** A sensitive, writeOnly or password field never takes a value from a loaded
 *  record: the form must not echo a secret back into an input. */
export function isSecretFormField(field: unknown): boolean {
  return (
    propertyOf(field, "sensitive") === true ||
    propertyOf(field, "writeOnly") === true ||
    propertyOf(field, "format") === "password"
  );
}

function pickDeclaredFields(
  record: unknown,
  fieldNames: readonly string[],
): Readonly<Record<string, unknown>> {
  if (typeof record !== "object" || record === null) return {};
  const picked: Record<string, unknown> = {};
  for (const name of fieldNames) {
    const value: unknown = Object.hasOwn(record, name) ? Reflect.get(record, name) : undefined;
    if (value !== undefined && value !== null) picked[name] = value;
  }
  return picked;
}

const NO_FIELDS: readonly string[] = [];

/** Help text for RenderEdit's `fieldDescription`: undefined while a referenced value is still missing. */
export function fieldDescriptionResolver(
  descriptions: Readonly<Record<string, FieldTextRef>>,
  translate: Translate,
  valuesForText: (values: FormValues) => Readonly<Record<string, unknown>> = (values) => values,
): (fieldName: string, values: FormValues) => string | undefined {
  return (fieldName, values) => {
    const ref = descriptions[fieldName];
    if (ref === undefined) return undefined;
    const { text, complete } = resolveFieldText(ref, valuesForText(values), translate);
    return complete ? text : undefined;
  };
}

// The hub serves an answer another view still holds (and revalidates it in the background), but the
// form seeds its inputs once: opening it from that answer would pin stale values.
export function useRefetchOnOpen(query: {
  readonly data: unknown;
  readonly refetch: () => Promise<void>;
}): boolean {
  const hadCachedAnswer = useRef(query.data !== null);
  const [refreshedOnOpen, setRefreshedOnOpen] = useState(false);
  const awaitingFreshAnswer = hadCachedAnswer.current && !refreshedOnOpen;
  const { refetch } = query;
  useEffect(() => {
    if (!awaitingFreshAnswer) return;
    let active = true;
    void refetch().finally(() => {
      if (active) setRefreshedOnOpen(true);
    });
    return () => {
      active = false;
    };
  }, [awaitingFreshAnswer, refetch]);
  return awaitingFreshAnswer;
}

/** Loads the initial values of an actionForm declaring `load`; undefined for a
 *  form without `load`. */
export function useActionFormLoad(
  load: ActionFormLoad | undefined,
  recordId: string | undefined,
  fieldNames: readonly string[],
  summaryFieldNames: readonly string[] = NO_FIELDS,
  prefill?: Readonly<Record<string, unknown>>,
): ActionFormLoadState | undefined {
  const isSingleton = load?.singleton === true;
  const query = useQuery<unknown>(
    load?.query ?? "",
    {
      ...(load?.passPrefill === true && prefill),
      ...(isSingleton ? {} : { [load?.idParam ?? DEFAULT_LOAD_ID_PARAM]: recordId }),
    },
    { enabled: load !== undefined && (isSingleton || recordId !== undefined) },
  );
  const awaitingFreshAnswer = useRefetchOnOpen(query);
  // A reload of the record already shown must not take the form, and what was typed, off the screen.
  const recordKey = JSON.stringify([load?.query, recordId, load?.passPrefill === true && prefill]);
  const shownRecordKey = useRef<string | undefined>(undefined);
  const values = useMemo(
    () => pickDeclaredFields(query.data, fieldNames),
    [query.data, fieldNames],
  );
  const summaryValues = useMemo(
    () => pickDeclaredFields(query.data, summaryFieldNames),
    [query.data, summaryFieldNames],
  );
  if (load === undefined) return undefined;
  if (!isSingleton && recordId === undefined) return { status: "missing-id" };
  const isRecordShown = shownRecordKey.current === recordKey;
  // A refused reload (401, 403, 404) can also drop the data; then the form has nothing left to show.
  if (query.error !== null && (!isRecordShown || query.data === null)) {
    return { status: "error", error: query.error };
  }
  if ((query.loading && !isRecordShown) || awaitingFreshAnswer) return { status: "loading" };
  if (query.data === null) return { status: "missing-record" };
  shownRecordKey.current = recordKey;
  const refetch: Extract<ActionFormLoadState, { status: "ready" }>["refetch"] = (options) => {
    if (options?.hideForm === true) shownRecordKey.current = undefined;
    return query.refetchWithOutcome();
  };
  return { status: "ready", values, summaryValues, refetch };
}

/** Banner for every `load` state that is not "ready". */
export function ActionFormLoadStatus({
  state,
  screenId,
  translate,
}: {
  readonly state: Exclude<ActionFormLoadState, { readonly status: "ready" }>;
  readonly screenId: string;
  readonly translate: Translate;
}): ReactNode {
  const { Banner, Text } = usePrimitives();
  switch (state.status) {
    case "loading":
      return <QueryLoadingBanner />;
    case "error":
      return (
        <Banner padded variant="error" testId="kumiko-screen-error">
          {dispatcherErrorText(state.error, translate)}
        </Banner>
      );
    case "missing-record":
      return (
        <Banner padded variant="error" testId="kumiko-screen-record-missing">
          {translate("kumiko.record.not-found.title")}
        </Banner>
      );
    case "missing-id":
      return (
        <Banner padded variant="error" testId="kumiko-screen-action-form-missing-id">
          Screen <Text variant="code">{screenId}</Text> (actionForm with load) needs a record id in
          the path or the clicked row.
        </Banner>
      );
    default: {
      const exhaustiveCheck: never = state;
      return exhaustiveCheck;
    }
  }
}

export type ResolvedSuccessLink = {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly onPress: () => void;
};

export type ResolvedSuccessFact = {
  readonly key: string;
  readonly label: string;
  readonly lines: readonly string[];
  /** Set for a `file` fact: stored file ids shown as a file list instead of lines. */
  readonly fileIds?: readonly string[];
  readonly emphasize?: boolean;
  readonly copyable?: boolean;
};

export type ResolvedSuccessItem = {
  readonly key: string;
  readonly label: string;
  readonly link?: ResolvedSuccessLink;
};

export type ActionFormSuccessState = {
  /** Undefined where a toast already says it. */
  readonly text: string | undefined;
  readonly links: readonly ResolvedSuccessLink[];
  readonly facts: readonly ResolvedSuccessFact[];
  /** Per-entry hints; while any is shown they replace `text`. */
  readonly items?: readonly ResolvedSuccessItem[];
  /** Files the handler result offers; each becomes a download button. */
  readonly downloads?: readonly ActionFormDownload[];
};

function formatTypedFact(
  entry: unknown,
  type: ActionFormValueType | undefined,
  locale: string,
): string | undefined {
  if (type === "money" && isMoneyValue(entry)) {
    return formatMoneyValue(entry, { locale });
  }
  if ((type === "date" || type === "timestamp") && typeof entry === "string") {
    return applyFormatSpec({ format: type, locale }, entry);
  }
  return undefined;
}

function factLine(entry: unknown, locale: string): string | undefined {
  if (typeof entry === "number") return entry.toLocaleString(locale);
  if (typeof entry === "string") return entry;
  if (typeof entry === "object" && entry !== null && "label" in entry) {
    return typeof entry.label === "string" ? entry.label : undefined;
  }
  return undefined;
}

function factLabel(
  fact: ActionFormSuccessFact,
  data: unknown,
  translate: (key: string, params?: Readonly<Record<string, unknown>>) => string,
  locale: string,
): string {
  if (fact.labelParams === undefined) return translate(fact.label);
  const params = Object.fromEntries(
    Object.entries(fact.labelParams).map(([name, source]) => {
      const { field, type } =
        typeof source === "string" ? { field: source, type: undefined } : source;
      const entry = propertyOf(data, field);
      return [name, formatTypedFact(entry, type, locale) ?? factLine(entry, locale) ?? ""];
    }),
  );
  return translate(fact.label, params);
}

export function resolveSuccessFacts(
  facts: readonly ActionFormSuccessFact[] | undefined,
  data: unknown,
  translate: (key: string, params?: Readonly<Record<string, unknown>>) => string,
  locale: string,
): readonly ResolvedSuccessFact[] {
  const resolved: ResolvedSuccessFact[] = [];
  (facts ?? []).forEach((fact, index) => {
    const value = propertyOf(data, fact.field);
    const valueType = fact.type;
    const label = factLabel(fact, data, translate, locale);
    if (valueType === "file") {
      const fileIds = fileIdsOf(value);
      if (fileIds.length > 0) {
        resolved.push({ key: String(index), label, lines: [], fileIds });
      }
      return;
    }
    const entries = Array.isArray(value) ? value : [value];
    const rawLines = entries.flatMap(
      (entry) => formatTypedFact(entry, valueType, locale) ?? factLine(entry, locale) ?? [],
    );
    const lines = fact.valueIsI18nKey === true ? rawLines.map((line) => translate(line)) : rawLines;
    if (lines.length > 0) {
      resolved.push({
        key: String(index),
        label,
        lines,
        ...(fact.emphasize === true && { emphasize: true }),
        ...(fact.copyable === true && { copyable: true }),
      });
    }
  });
  return resolved;
}

// Lines can repeat (two files with one name), so the position is the only stable key.
function positionedLines(
  lines: readonly string[],
): readonly { readonly position: string; readonly line: string }[] {
  return lines.map((line, position) => ({ position: String(position), line }));
}

function SuccessItemHints({
  items,
}: {
  readonly items: readonly ResolvedSuccessItem[];
}): ReactNode {
  const { Banner, Grid, Link, Text } = usePrimitives();
  return (
    <Grid columns={1} testId="action-form-success-items">
      {items.map((item) => (
        <Banner
          key={item.key}
          variant="hint"
          testId={`action-form-success-item-${item.key}`}
          {...(item.link !== undefined && {
            actions: (
              <Link
                href={item.link.href}
                onPress={item.link.onPress}
                className="underline"
                testId={`action-form-success-item-${item.key}-link`}
              >
                {item.link.label}
              </Link>
            ),
          })}
        >
          <Text>{item.label}</Text>
        </Banner>
      ))}
    </Grid>
  );
}

type SingleLineFact = ResolvedSuccessFact & { readonly lines: readonly [string] };

// ponytail: length stands in for "would wrap"; a right-aligned value that wraps reads ragged,
// so prose such as a hint or a note goes to the block form with its label above.
const NAME_VALUE_MAX_LENGTH = 40;

function isSingleLineFact(
  fact: ResolvedSuccessFact,
  nameValueOnly: boolean,
): fact is SingleLineFact {
  const [line] = fact.lines;
  return (
    fact.fileIds === undefined &&
    fact.lines.length === 1 &&
    line !== undefined &&
    (nameValueOnly || line.length <= NAME_VALUE_MAX_LENGTH)
  );
}

type FactSegment =
  | { readonly kind: "single-lines"; readonly facts: readonly SingleLineFact[] }
  | { readonly kind: "other"; readonly fact: ResolvedSuccessFact };

// Consecutive single-line facts share one name-value list so values line up in one column.
function segmentFacts(
  facts: readonly ResolvedSuccessFact[],
  nameValueOnly: boolean,
): readonly FactSegment[] {
  const segments: FactSegment[] = [];
  for (const fact of facts) {
    if (!isSingleLineFact(fact, nameValueOnly)) {
      segments.push({ kind: "other", fact });
      continue;
    }
    const last = segments[segments.length - 1];
    if (last?.kind === "single-lines") {
      segments[segments.length - 1] = { kind: "single-lines", facts: [...last.facts, fact] };
    } else {
      segments.push({ kind: "single-lines", facts: [fact] });
    }
  }
  return segments;
}

/** Single-line facts as a name-value list (or KPI tiles), a list of values or files as a block; shared by the success box and the preview panel. */
export function ActionFormFacts({
  testIdPrefix = "action-form-success-fact",
  facts,
  tiles = false,
  nameValueOnly = false,
}: {
  readonly facts: readonly ResolvedSuccessFact[];
  readonly testIdPrefix?: string;
  readonly tiles?: boolean;
  /** Single-line facts stay name/value rows whatever their length, as a label column with left-aligned values; the value may wrap. */
  readonly nameValueOnly?: boolean;
}): ReactNode {
  const { FileValueList, Grid, KeyValueList, Metric, MetricBand, Text } = usePrimitives();
  const t = useTranslation();
  const copyLabels = {
    label: t("kumiko.copy.copy"),
    copiedLabel: t("kumiko.copy.copied"),
  };
  return segmentFacts(facts, nameValueOnly).map((segment) => {
    if (segment.kind === "single-lines" && tiles) {
      return (
        <MetricBand key={segment.facts[0]?.key} tiles flush>
          {segment.facts.map((fact) => (
            <Metric
              key={fact.key}
              tile
              label={fact.label}
              value={fact.lines[0]}
              {...(fact.emphasize === true && { emphasize: true })}
              testId={`${testIdPrefix}-${fact.key}`}
            />
          ))}
        </MetricBand>
      );
    }
    if (segment.kind === "single-lines") {
      return (
        <KeyValueList
          key={segment.facts[0]?.key}
          {...(nameValueOnly && { valueAlign: "start" as const })}
          rows={segment.facts.map((fact) => ({
            key: fact.key,
            label: fact.label,
            value: fact.lines[0],
            ...(fact.emphasize === true && { emphasize: true }),
            ...(fact.copyable === true && { copyable: copyLabels }),
          }))}
        />
      );
    }
    const { fact } = segment;
    const factTestId = `${testIdPrefix}-${fact.key}`;
    if (fact.fileIds !== undefined) {
      return (
        <Grid key={fact.key} columns={1} testId={factTestId}>
          <Text variant="muted">{fact.label}</Text>
          <FileValueList fileIds={fact.fileIds} testId={`${factTestId}-files`} />
        </Grid>
      );
    }
    return (
      <Grid key={fact.key} columns={1} testId={factTestId}>
        <Text variant="muted">{fact.label}</Text>
        {positionedLines(fact.lines).map(({ position, line }) => (
          <Text key={position} testId={`${factTestId}-line-${position}`}>
            {line}
          </Text>
        ))}
      </Grid>
    );
  });
}

export function ActionFormSuccessBanner({
  success,
}: {
  readonly success: ActionFormSuccessState;
}): ReactNode {
  const { Banner, Button, Grid, Link, Text } = usePrimitives();
  const items = success.items ?? [];
  const saveFile = useMimeFileSaver();
  const downloads = saveFile === undefined ? [] : (success.downloads ?? []);
  const hasFactsOrLinks = success.facts.length > 0 || success.links.length > 0;
  if (items.length > 0 && !hasFactsOrLinks) return <SuccessItemHints items={items} />;
  // Text renders inline, so the message and each fact sit in a one-column grid to get their own lines.
  const banner = (
    <Banner variant="info" testId="action-form-success">
      <Grid columns={1}>
        {items.length === 0 && success.text !== undefined && (
          <Text testId="action-form-success-text">{success.text}</Text>
        )}
        <ActionFormFacts facts={success.facts} />
        {downloads.map((download, position) => (
          <Button
            key={`${download.fileName}-${download.label}`}
            variant="secondary"
            size="sm"
            icon="download"
            onClick={() => saveFile?.(download.fileName, download.mimeType, download.content)}
            testId={`action-form-success-download-${position}`}
          >
            {download.label}
          </Button>
        ))}
      </Grid>
      {success.links.map((link) => (
        <Link
          key={link.key}
          href={link.href}
          onPress={link.onPress}
          className="ml-2 underline"
          testId={`action-form-success-link-${link.key}`}
        >
          {link.label}
        </Link>
      ))}
    </Banner>
  );
  if (items.length === 0) return banner;
  return (
    <Grid columns={1}>
      <SuccessItemHints items={items} />
      {banner}
    </Grid>
  );
}
