import type { FieldIssue } from "../dispatcher/index.ts";
import { createStore, type WritableStore } from "../store/index.ts";
import { valuesDiff } from "./form-values.ts";
import type {
  FieldConditions,
  FieldConditionValue,
  FieldState,
  FormControllerOptions,
  FormSnapshot,
  FormValues,
} from "./types.ts";

/** The mutable internals of one form controller. Call `invalidate` after writing to them. */
export type FormState<TValues extends FormValues, TCtx> = {
  values: TValues;
  initial: TValues;
  errors: Readonly<Record<string, readonly FieldIssue[]>>;
  ctx: TCtx;
  // Keys last submitted as "" (intentional clear). Survives rebase so a later
  // submit of other fields does not drop them.
  readonly forceIncludeEmpty: Set<string>;
  readonly store: WritableStore<FormSnapshot<TValues>>;
  readonly invalidate: () => void;
};

export function createFormState<TValues extends FormValues, TCtx>(
  options: FormControllerOptions<TValues, TCtx>,
): FormState<TValues, TCtx> {
  // Shallow copy so mutating the input after creation doesn't bleed into
  // the controller's internal state.
  const base = {
    values: { ...options.initial },
    initial: { ...options.initial },
    errors: Object.freeze({}),
    // `undefined` is valid when no predicate depends on ctx.
    ctx: (options.ctx as TCtx) ?? (undefined as TCtx),
  };
  // The Store keeps the snapshot identity stable until invalidate() swaps it:
  // React's useSyncExternalStore decides on a re-render by that identity.
  const store = createStore<FormSnapshot<TValues>>(buildSnapshot(options, base));
  const form: FormState<TValues, TCtx> = {
    ...base,
    forceIncludeEmpty: new Set<string>(),
    store,
    invalidate: () => store.setState(buildSnapshot(options, form)),
  };
  return form;
}

// Frozen shallowly: a stray `snapshot.values = …` throws, while sub-controllers
// keep managing their own sub-trees.
function buildSnapshot<TValues extends FormValues, TCtx>(
  options: FormControllerOptions<TValues, TCtx>,
  form: Pick<FormState<TValues, TCtx>, "values" | "initial" | "errors" | "ctx">,
): FormSnapshot<TValues> {
  const { values, initial, errors } = form;
  const changes = valuesDiff(values, initial);
  const isDirty = Object.keys(changes).length > 0;
  const fields = Object.freeze(computeFieldStates(options.fields, values, form.ctx));
  return Object.freeze({
    values,
    initial,
    changes,
    isDirty,
    isUnchanged: !isDirty,
    errors,
    fields,
  });
}

export function computeFieldStates<TValues extends FormValues, TCtx>(
  rules: Readonly<Record<string, FieldConditions<TValues, TCtx>>> | undefined,
  values: TValues,
  ctx: TCtx,
): Record<string, FieldState> {
  return Object.fromEntries(
    Object.entries(rules ?? {}).map(([fieldKey, rule]) => [
      fieldKey,
      {
        visible: evalCondition(rule.visible, true, values, ctx),
        readonly: evalCondition(rule.readonly, false, values, ctx),
        required: evalCondition(rule.required, false, values, ctx),
      },
    ]),
  );
}

// `undefined` means "condition not declared"; the caller passes the field default.
function evalCondition<TValues extends FormValues, TCtx>(
  condition: FieldConditionValue<TValues, TCtx> | undefined,
  fallback: boolean,
  values: TValues,
  ctx: TCtx,
): boolean {
  if (condition === undefined) return fallback;
  if (typeof condition === "boolean") return condition;
  return condition(values, ctx);
}
