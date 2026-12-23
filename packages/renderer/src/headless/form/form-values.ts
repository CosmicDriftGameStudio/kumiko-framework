import { structurallyEqual } from "../structurally-equal.ts";
import type { FormSnapshot, FormValues } from "./types.ts";

// Compares by reference: the form-controller contract is that mutators build new
// references. Object.is keeps a re-typed NaN from marking the field dirty.
export function valuesDiff<TValues extends FormValues>(
  current: TValues,
  initial: TValues,
): Partial<TValues> {
  // Both sides, so a key deleted from current still counts as a change.
  const keys = [...new Set([...Object.keys(current), ...Object.keys(initial)])];
  const changed = keys.filter((key) => !Object.is(current[key], initial[key]));
  return Object.fromEntries(changed.map((key) => [key, current[key]])) as Partial<TValues>; // @cast-boundary form-values
}

// The seed of an untouched optional money field (buildInitialValues); never a valid payload value.
export function isCurrencyOnlyMoney(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "currency" in value &&
    !("amount" in value && value.amount !== undefined)
  );
}

// buildInitialValues seeds untouched optional fields with "" for controlled inputs;
// a `.optional()` server schema accepts undefined but not "". String-only: number/money
// seed to 0 and boolean to false, and those untouched seeds are still submitted. Fixing
// that needs per-field seed tracking, not a wider strip predicate here.
// A money seed is stripped only while the initial value was that seed too: clearing a stored
// amount must reach the server, which rejects it visibly instead of keeping the old amount.
export function stripUntouchedEmptyStrings<TValues extends FormValues>(
  values: TValues,
  initial: TValues,
  forceIncludeEmpty: ReadonlySet<string>,
): TValues {
  const isUntouchedSeed = (key: string): boolean => {
    // Keys previously submitted as "" after a real clear must survive post-rebase submits.
    const isEmptyString = !forceIncludeEmpty.has(key) && values[key] === "" && initial[key] === "";
    return isEmptyString || (isCurrencyOnlyMoney(values[key]) && isCurrencyOnlyMoney(initial[key]));
  };
  if (!Object.keys(values).some(isUntouchedSeed)) return values;
  const kept = Object.entries(values).filter(([key]) => !isUntouchedSeed(key));
  return Object.fromEntries(kept) as TValues; // @cast-boundary form-values
}

// A footer action's values go into this one submit; only a successful write takes them into the
// form, so a failed submit does not leave them behind for the next Save.
export function snapshotWithPayloadPatch<TValues extends FormValues>(
  snapshot: FormSnapshot<TValues>,
  payloadPatch: Partial<TValues>,
): FormSnapshot<TValues> {
  return {
    ...snapshot,
    values: { ...snapshot.values, ...payloadPatch },
    changes: { ...snapshot.changes, ...payloadPatch },
    isDirty: true,
    isUnchanged: false,
  };
}

/** Three-way merge of freshly loaded server values into the form's values and baseline. */
export function mergeServerValues<TValues extends FormValues>(
  values: TValues,
  initial: TValues,
  next: Partial<TValues>,
) {
  let nextValues: TValues = values;
  let nextInitial: TValues = initial;
  const adopted: string[] = [];
  const settled: string[] = [];
  const conflicts: Record<string, unknown> = {};
  for (const [field, theirs] of Object.entries(next)) {
    // skip: the server did not change this field
    if (structurallyEqual(theirs, nextInitial[field])) continue;
    const wasUntouched = structurallyEqual(nextValues[field], nextInitial[field]);
    const sameAsTheirs = structurallyEqual(nextValues[field], theirs);
    nextInitial = { ...nextInitial, [field]: theirs };
    if (wasUntouched || sameAsTheirs) {
      // Same content takes their reference: the diff compares by reference.
      nextValues = { ...nextValues, [field]: theirs };
      if (wasUntouched && !sameAsTheirs) adopted.push(field);
      if (!wasUntouched && sameAsTheirs) settled.push(field);
    } else {
      conflicts[field] = theirs;
    }
  }
  return { values: nextValues, initial: nextInitial, adopted, conflicts, settled };
}
