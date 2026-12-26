import type { OptionsQueryPayload } from "@cosmicdrift/kumiko-types/fields";
import { type ReactNode, useRef } from "react";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { usePrimitives } from "../primitives.tsx";
import { resolveOptionsQueryPayload } from "./query-options-select.tsx";

export type SelectOptionEntry = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
  /** The option this one belongs to (`display: "grouped"`). */
  readonly parent?: string;
  /** Heading the option stands under (`display: "grouped"`). */
  readonly group?: string;
};

type AvailabilityRow = {
  readonly value: string;
  readonly disabled?: boolean;
  readonly hint?: string;
};

type AvailabilityResult = { readonly rows: readonly unknown[] };

// Rows come from a query handler, so they are checked once here instead of trusted.
function isAvailabilityRow(row: unknown): row is AvailabilityRow {
  return (
    typeof row === "object" &&
    row !== null &&
    "value" in row &&
    typeof row.value === "string" &&
    (!("disabled" in row) || row.disabled === undefined || typeof row.disabled === "boolean") &&
    (!("hint" in row) || row.hint === undefined || typeof row.hint === "string")
  );
}

// Static options with the translated labels of the view-model.
export function staticSelectOptions(field: EditFieldViewModel): readonly SelectOptionEntry[] {
  const labels = field.optionLabels;
  const descriptions = field.optionDescriptions;
  return (field.options ?? []).map((value) => {
    const description = descriptions?.[value];
    return {
      value,
      label: labels?.[value] ?? value,
      ...(description !== undefined && { description }),
    };
  });
}

// Static options stay authoritative: rows for unknown values are ignored, and the
// stored value is never disabled so a downgraded tenant keeps seeing its choice.
export function mergeOptionAvailability(
  options: readonly SelectOptionEntry[],
  rows: readonly unknown[],
  current: string,
): readonly SelectOptionEntry[] {
  const byValue = new Map<string, AvailabilityRow>();
  for (const row of rows) {
    if (isAvailabilityRow(row)) byValue.set(row.value, row);
  }
  return options.map((option) => {
    const row = byValue.get(option.value);
    if (row === undefined) return option;
    const disabled = row.disabled === true && option.value !== current;
    return {
      ...option,
      ...(row.hint !== undefined && { description: row.hint }),
      ...(disabled && { disabled: true }),
    };
  });
}

// Unavailable options are dropped unless the target already held them when the
// form mounted; those stay listed but disabled, because the write path keeps
// values the caller cannot grant and an unchecked one could never be re-checked.
export function filterUnavailableOptions(
  options: readonly SelectOptionEntry[],
  rows: readonly unknown[],
  heldValues: ReadonlySet<string>,
): readonly SelectOptionEntry[] {
  const unavailable = new Set<string>();
  for (const row of rows) {
    if (isAvailabilityRow(row) && row.disabled === true) unavailable.add(row.value);
  }
  return options.flatMap((option): readonly SelectOptionEntry[] => {
    if (!unavailable.has(option.value)) return [option];
    return heldValues.has(option.value) ? [{ ...option, disabled: true }] : [];
  });
}

type AvailabilityOptionsMultiSelectProps = {
  readonly field: EditFieldViewModel;
  readonly query: string;
  readonly initialValues: readonly string[];
  readonly children: (options: readonly SelectOptionEntry[]) => ReactNode;
};

// Until the result arrives, and when the query fails, every static option is
// shown; the write path enforces the rule either way.
export function AvailabilityOptionsMultiSelect({
  field,
  query,
  initialValues,
  children,
}: AvailabilityOptionsMultiSelectProps): ReactNode {
  const { data } = useQuery<AvailabilityResult>(query, {});
  const heldAtMount = useRef(new Set(initialValues));
  return children(
    filterUnavailableOptions(staticSelectOptions(field), data?.rows ?? [], heldAtMount.current),
  );
}

type AvailabilityOptionsSelectProps = {
  readonly field: EditFieldViewModel;
  readonly query: string;
  readonly payload: OptionsQueryPayload;
  readonly row: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly hasError: boolean;
  readonly onChange: (value: unknown) => void;
};

// Select with static options whose availability (SelectFieldDef.optionsAvailabilityQuery)
// comes from a query, so it has to be a mounted component for useQuery. Until the
// result arrives, and when the query fails, every option stays choosable; the write
// path enforces the rule either way.
export function AvailabilityOptionsSelect({
  field,
  query,
  payload,
  row,
  id,
  hasError,
  onChange,
}: AvailabilityOptionsSelectProps): ReactNode {
  const { Input } = usePrimitives();
  const { data } = useQuery<AvailabilityResult>(query, resolveOptionsQueryPayload(payload, row));
  const current = typeof field.value === "string" ? field.value : "";
  const display =
    field.display === "radio" || field.display === "dropdown" ? field.display : undefined;
  return (
    <Input
      kind="select"
      id={id}
      name={field.field}
      disabled={field.readOnly}
      required={field.required}
      hasError={hasError}
      value={current}
      onChange={(v) => onChange(v)}
      options={mergeOptionAvailability(staticSelectOptions(field), data?.rows ?? [], current)}
      {...(display !== undefined && { display })}
      {...(display === "radio" &&
        field.radioVariant !== undefined && { radioVariant: field.radioVariant })}
      {...(field.optionTones !== undefined && { optionTones: field.optionTones })}
    />
  );
}
