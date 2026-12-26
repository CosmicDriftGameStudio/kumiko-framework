import { adoptIntoForm, rebaseFields, rebaseTo, resetForm, seedField } from "./form-baseline.ts";
import { clearFormErrors, validateForm } from "./form-errors.ts";
import { createFormState } from "./form-state.ts";
import { createFormSubmitter } from "./form-submit.ts";
import type { FormController, FormControllerOptions, FormValues } from "./types.ts";

export function createFormController<TValues extends FormValues, TCtx = unknown>(
  options: FormControllerOptions<TValues, TCtx>,
): FormController<TValues> {
  const form = createFormState(options);
  const submitter = createFormSubmitter(form, options);

  return {
    getSnapshot: form.store.getSnapshot,
    subscribe: form.store.subscribe,
    setField(key, value) {
      // skip: value unchanged, avoid notify/re-render on every keystroke of an untouched field
      if (Object.is(form.values[key], value)) return;
      form.values = { ...form.values, [key]: value };
      form.invalidate();
    },
    setValues(partial) {
      const changed = Object.entries(partial).some(
        ([key, value]) => !Object.is(form.values[key], value),
      );
      // skip: no key in partial actually changed, avoid no-op notify
      if (!changed) return;
      form.values = { ...form.values, ...partial };
      form.invalidate();
    },
    clearErrors: (path) => clearFormErrors(form, path),
    setErrors(nextErrors) {
      form.errors = Object.freeze({ ...nextErrors });
      form.invalidate();
    },
    validate: (scope) => validateForm(form, options, scope),
    reset: () => resetForm(form),
    rebase: (saved) => rebaseTo(form, saved ?? form.values),
    rebaseFields: (fields) => rebaseFields(form, fields),
    async adoptServerValues(next) {
      // A save in flight decides the baseline; merging before it settles would mix two baselines.
      const pending = submitter.pending();
      if (pending) await pending.catch(() => undefined);
      return adoptIntoForm(form, next);
    },
    seedField: (field, value) => seedField(form, field, value),
    setCtx(nextCtx) {
      // setCtx takes unknown so callers need no generics; a wrong shape fails inside the predicate.
      form.ctx = nextCtx as TCtx;
      form.invalidate();
    },
    submit: submitter.submit,
    trackWrite: submitter.trackWrite,
  };
}
