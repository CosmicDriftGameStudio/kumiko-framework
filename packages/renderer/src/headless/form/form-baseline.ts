import type { FormState } from "./form-state.ts";
import { mergeServerValues } from "./form-values.ts";
import type { AdoptServerValuesResult, FormValues } from "./types.ts";

// Moves the baseline to `saved` and leaves `values` untouched. After a submit that is
// the snapshot actually SENT, not the current values: edits typed while the write was
// in flight never reached the server and must stay dirty.
export function rebaseTo<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  saved: TValues,
): void {
  form.initial = { ...saved };
  if (Object.keys(form.errors).length > 0) form.errors = Object.freeze({});
  form.invalidate();
}

export function rebaseFields<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  fields: readonly string[],
): void {
  form.initial = {
    ...form.initial,
    ...Object.fromEntries(fields.map((field) => [field, form.values[field]])),
  };
  form.invalidate();
}

export function seedField<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  field: string,
  value: unknown,
): void {
  // skip: touched field keeps the user's input, a seed must not overwrite it
  if (!Object.is(form.values[field], form.initial[field])) return;
  form.initial = { ...form.initial, [field]: value };
  form.values = { ...form.values, [field]: value };
  form.invalidate();
}

export function adoptIntoForm<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  next: Partial<TValues>,
): AdoptServerValuesResult {
  const wasDirty = form.store.getSnapshot().isDirty;
  const merged = mergeServerValues(form.values, form.initial, next);
  if (merged.initial !== form.initial) {
    form.values = merged.values;
    form.initial = merged.initial;
    form.invalidate();
  }
  const { adopted, conflicts, settled } = merged;
  return { adopted, conflicts, settled, wasDirty };
}

export function resetForm<TValues extends FormValues, TCtx>(form: FormState<TValues, TCtx>): void {
  const alreadyClean =
    !form.store.getSnapshot().isDirty && Object.keys(form.errors).length === 0;
  // skip: already at baseline with no errors, no-op reset
  if (alreadyClean) return;
  form.values = { ...form.initial };
  form.errors = Object.freeze({});
  form.forceIncludeEmpty.clear();
  form.invalidate();
}
