import type { FieldIssue } from "../dispatcher/index.ts";
import { computeFieldStates, type FormState } from "./form-state.ts";
import type { FormControllerOptions, FormValues } from "./types.ts";
import { groupIssuesByPath, relevantFieldIssues, zodErrorToFieldIssues } from "./zod-bridge.ts";

type ValidateOptions = { readonly includeRoot?: boolean };

// See the validate() doc comment in types.ts for the scope contract.
export function validateForm<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  options: FormControllerOptions<TValues, TCtx>,
  scope?: readonly string[],
  opts?: ValidateOptions,
): boolean {
  const issues = currentIssues(form, options, scope, opts);
  if (issues.length === 0) {
    if (Object.keys(form.errors).length > 0) {
      replaceScopedErrors(form, scope, {});
      form.invalidate();
    }
    return true;
  }
  replaceScopedErrors(form, scope, groupIssuesByPath(issues));
  form.invalidate();
  return false;
}

function currentIssues<TValues extends FormValues, TCtx>(
  { values, ctx }: FormState<TValues, TCtx>,
  options: FormControllerOptions<TValues, TCtx>,
  scope: readonly string[] | undefined,
  opts: ValidateOptions | undefined,
): readonly FieldIssue[] {
  if (!options.schema) return [];
  const fieldStates = computeFieldStates(options.fields, values, ctx);
  const parsed = options.schema.safeParse(values);
  if (parsed.success) return [];
  const hidden = Object.entries(fieldStates).filter(([, state]) => !state.visible);
  // Root-level .refine() issues use path "(root)". Wizard step validate()
  // still drops them; submit() passes includeRoot so RenderEdit
  // fields={…} cannot silently skip cross-field rules.
  return relevantFieldIssues(zodErrorToFieldIssues(parsed.error), {
    hiddenFields: new Set(hidden.map(([fieldKey]) => fieldKey)),
    ...(scope !== undefined && { scope }),
    includeRoot: opts?.includeRoot === true,
  });
}

// A scoped run must not touch errors outside its scope: a clean step-2 validate()
// must not wipe step-1's still unresolved errors, and vice versa.
function replaceScopedErrors<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  scope: readonly string[] | undefined,
  grouped: Readonly<Record<string, readonly FieldIssue[]>>,
): void {
  if (scope === undefined) {
    form.errors = Object.freeze(grouped);
    // skip: unscoped replace — wholesale overwrite, nothing left to merge
    return;
  }
  // `address.city` must not pull in its sibling `address.zip`.
  const isInScope = (path: string): boolean =>
    scope.some((entry) => path === entry || path.startsWith(`${entry}.`));
  const outside = Object.entries(form.errors).filter(([path]) => !isInScope(path));
  form.errors = Object.freeze({ ...Object.fromEntries(outside), ...grouped });
}

export function clearFormErrors<TValues extends FormValues, TCtx>(
  form: FormState<TValues, TCtx>,
  path: string | undefined,
): void {
  if (path === undefined) {
    // skip: no errors present, avoid no-op notify
    if (Object.keys(form.errors).length === 0) return;
    form.errors = Object.freeze({});
  } else {
    // skip: path has no error entry, avoid no-op notify
    if (!(path in form.errors)) return;
    const next: Record<string, readonly FieldIssue[]> = { ...form.errors };
    delete next[path];
    form.errors = Object.freeze(next);
  }
  form.invalidate();
}
