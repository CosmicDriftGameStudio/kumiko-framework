import { isOptionsQueryFieldRef, type OptionsQueryPayload } from "@cosmicdrift/kumiko-types/fields";
import { type ReactNode, useEffect, useRef } from "react";
import { QueryErrorBanner } from "../app/query-state-banners.tsx";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import type { SelectOptionEntry } from "./availability-options-select.tsx";

type OptionRow = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly group?: string;
  readonly default?: boolean;
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly aside?: string;
  readonly parent?: string;
};

// `hint` is the reason an option is unavailable and takes the description slot, like the
// static availability merge. The stored value is never disabled, so it stays visibly selected.
function toSelectOption(row: OptionRow, current: string) {
  const description = row.hint ?? row.description;
  return {
    value: row.value,
    label: row.label,
    ...(description !== undefined && { description }),
    ...(row.group !== undefined && { group: row.group }),
    ...(row.disabled === true && row.value !== current && { disabled: true }),
    ...(row.aside !== undefined && { aside: row.aside }),
    ...(row.parent !== undefined && { parent: row.parent }),
  };
}

type OptionsQueryResult = { readonly rows: readonly OptionRow[] };

type ResolvedOptionsQueryPayload = Readonly<Record<string, string | number | boolean>>;

function isPayloadScalar(value: unknown): value is string | number | boolean {
  return (
    (typeof value === "string" && value !== "") ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

// An empty sibling value drops its key, so "nothing chosen yet" reaches the query
// handler as an absent property, not as "" / null.
export function resolveOptionsQueryPayload(
  payload: OptionsQueryPayload,
  row: Readonly<Record<string, unknown>>,
): ResolvedOptionsQueryPayload {
  const resolved: Record<string, string | number | boolean> = {};
  for (const [name, entry] of Object.entries(payload)) {
    const value = isOptionsQueryFieldRef(entry) ? row[entry.field] : entry;
    if (isPayloadScalar(value)) resolved[name] = value;
  }
  return resolved;
}

type QueryOptionsSelectProps = {
  readonly field: EditFieldViewModel;
  readonly query: string;
  readonly payload: OptionsQueryPayload;
  readonly row: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly hasError: boolean;
  readonly onChange: (value: unknown) => void;
  readonly onSuggest?: (value: string) => void;
};

// Without any answer there are no options to choose from, so the reason and a retry take their place.
function useOptionsQuery(query: string, payload: ResolvedOptionsQueryPayload) {
  const t = useTranslation();
  const { data, loading, error, refetch } = useQuery<OptionsQueryResult>(query, payload);
  const failure =
    data === null && error !== null ? (
      <QueryErrorBanner error={error} translate={t} onRetry={refetch} padded={false} />
    ) : null;
  return { data, loading, failure };
}

// Select whose options come from a query (SelectFieldDef.optionsQuery), so it
// has to be a mounted component for useQuery. useQuery re-fetches on the
// serialized payload, hence no payload memoization here.
export function QueryOptionsSelect({
  field,
  query,
  payload,
  row,
  id,
  hasError,
  onChange,
  onSuggest,
}: QueryOptionsSelectProps): ReactNode {
  const { Input } = usePrimitives();
  const resolvedPayload = resolveOptionsQueryPayload(payload, row);
  const payloadKey = JSON.stringify(resolvedPayload);
  const { data, loading, failure } = useOptionsQuery(query, resolvedPayload);
  const current = typeof field.value === "string" ? field.value : "";
  const rows = data?.rows ?? [];

  // useQuery keeps the previous data while a changed payload reloads, and a
  // superseded response is aborted — so a fresh `data` object always belongs to
  // the payload of the render it arrives in. The first load never clears (a stored
  // value missing there stays visible); only a load after a payload change does.
  const settledPayloadKey = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per loaded result, not on every keystroke
  useEffect(() => {
    if (data === null) return;
    const previousKey = settledPayloadKey.current;
    settledPayloadKey.current = payloadKey;
    const payloadChanged = previousKey !== null && previousKey !== payloadKey;
    const discarded =
      payloadChanged && current !== "" && !data.rows.some((row) => row.value === current);
    const suggestion =
      onSuggest === undefined
        ? undefined
        : data.rows.find((row) => row.default === true && row.disabled !== true);
    if (payloadChanged) {
      // The user's sibling edit caused this load, so the form is dirty anyway: a
      // discarded value is replaced by the suggestion in one change.
      if (current !== "" && !discarded) return;
      if (suggestion) onChange(suggestion.value);
      else if (discarded) onChange("");
    } else if (current === "" && suggestion) {
      onSuggest?.(suggestion.value);
    }
  }, [data]);

  // A stored value missing from the result (still loading, or dropped from the
  // catalog) must stay visible instead of silently turning into "nothing selected".
  const rowOptions = rows.map((row) => toSelectOption(row, current));
  const options =
    current !== "" && !rows.some((row) => row.value === current)
      ? [{ value: current, label: current }, ...rowOptions]
      : rowOptions;
  // Keeps the presentation stable: without it the empty loading state would pick
  // radio/dropdown by option count and jump once the rows arrive.
  const display =
    field.display === "radio" || field.display === "dropdown" ? field.display : "dropdown";
  return (
    <>
      {failure}
      <Input
        kind="select"
        id={id}
        name={field.field}
        disabled={field.readOnly || loading}
        required={field.required}
        hasError={hasError}
        value={current}
        onChange={(v) => onChange(v)}
        options={options}
        display={display}
        {...(field.emptyLabel !== undefined && { emptyLabel: field.emptyLabel })}
        {...(display === "radio" &&
          field.radioVariant !== undefined && { radioVariant: field.radioVariant })}
        {...(field.optionTones !== undefined && { optionTones: field.optionTones })}
      />
    </>
  );
}

// Badge text for stored values of an optionsQuery select: the rows' labels once
// loaded, the raw value while loading or when it is not in the result.
export function QueryOptionLabel({
  query,
  payload,
  value,
}: {
  readonly query: string;
  readonly payload: ResolvedOptionsQueryPayload;
  readonly value: string | number | boolean | readonly string[];
}): ReactNode {
  const { data } = useQuery<OptionsQueryResult>(query, payload);
  const values = typeof value === "object" ? value : [value];
  return values
    .map((one) => data?.rows.find((row) => row.value === one)?.label ?? String(one))
    .join(", ");
}

type QueryOptionsMultiSelectProps = {
  readonly query: string;
  readonly payload: OptionsQueryPayload;
  readonly row: Readonly<Record<string, unknown>>;
  readonly values: readonly string[];
  readonly onChange: (value: unknown) => void;
  /** The native field frame reads it too, to know what the options are drawn as. */
  readonly display?: string | undefined;
  readonly children: (options: readonly SelectOptionEntry[]) => ReactNode;
};

// MultiSelect whose options come from a query (MultiSelectFieldDef.optionsQuery).
export function QueryOptionsMultiSelect({
  query,
  payload,
  row,
  values,
  onChange,
  display,
  children,
}: QueryOptionsMultiSelectProps): ReactNode {
  const resolvedPayload = resolveOptionsQueryPayload(payload, row);
  const payloadKey = JSON.stringify(resolvedPayload);
  const { data, failure } = useOptionsQuery(query, resolvedPayload);
  const settledData = useRef<OptionsQueryResult | null>(null);
  const settledPayloadKey = useRef<string | null>(null);
  // Acts once per fresh result object: useQuery keeps the old data while a changed payload reloads,
  // so only a new `data` belongs to the current payload. A first load keeps stored values; a load
  // after a payload change drops values the new rows no longer contain.
  useEffect(() => {
    if (data === null || data === settledData.current) return;
    settledData.current = data;
    const previousKey = settledPayloadKey.current;
    settledPayloadKey.current = payloadKey;
    if (previousKey === null || previousKey === payloadKey) return;
    const kept = values.filter((value) => data.rows.some((r) => r.value === value));
    if (kept.length !== values.length) onChange(kept);
  }, [data, payloadKey, values, onChange]);
  // Which groups start open is decided once, from rows that name their group.
  if (display === "grouped" && data === null) return failure;
  const rows = data?.rows ?? [];
  const missing = values.filter((value) => !rows.some((r) => r.value === value));
  const options: SelectOptionEntry[] = [
    ...missing.map((value) => ({ value, label: value })),
    ...rows.map((r) => {
      const { value, label, description, disabled, parent, group } = toSelectOption(r, "");
      return {
        value,
        label,
        ...(description !== undefined && { description }),
        ...(parent !== undefined && { parent }),
        ...(group !== undefined && { group }),
        ...(disabled === true && !values.includes(value) && { disabled: true }),
      };
    }),
  ];
  return (
    <>
      {failure}
      {children(options)}
    </>
  );
}
