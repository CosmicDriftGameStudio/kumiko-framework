import type {
  EditFieldSpec,
  EntityDefinition,
  EntityEditScreenDefinition,
  FieldDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import {
  conditionLeaves,
  evalFieldCondition,
  findMissingConditionalRequirements,
  findUnavailableSelectOptions,
  isFieldRequired,
  isUnchangedValue,
  NO_WIDGET_FIELD_TYPES,
} from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import { asCustomIssue } from "../headless/form/zod-bridge.ts";
import { type EditFormMode, I18N_KEY_PARAM } from "../headless/index.ts";
import { layoutEditFields } from "./layout-fields.ts";

// `required` means "has a value", not "is truthy" — `false` and `0` count
// as present, only the actually-empty representations don't.
export function isPresent(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return false;
  if (Array.isArray(value) && value.length === 0) return false;
  // A money field seeded with its currency only has no amount yet.
  if (typeof value === "object" && "currency" in value && !("amount" in value)) return false;
  return true;
}

function isEmbeddedListField(field: FieldDefinition): boolean {
  return field.type === "embedded" && field.multiple === true;
}

// Renders raw to the user without a de+en default in i18n-defaults.ts.
export const REQUIRED_FIELD_I18N_KEY = "kumiko.validation.required";
export const OPTION_NOT_AVAILABLE_I18N_KEY = "kumiko.validation.optionNotAvailable";
export const BEFORE_START_I18N_KEY = "kumiko.validation.beforeStart";

function isRequiredValueMissing(
  spec: Exclude<EditFieldSpec, string>,
  field: FieldDefinition,
  record: Record<string, unknown>,
  unchangedFrom: Readonly<Record<string, unknown>> | undefined,
): boolean {
  // Screen-spec `required` overrides the entity default, mirroring
  // `view-model/edit.ts` — the rendered form is the reference, and a
  // presence check stricter than the form blocks the user for nothing.
  const isRequired =
    spec.required === undefined
      ? isFieldRequired(field, record)
      : evalFieldCondition(spec.required, record);
  if (!isRequired) return false;
  // Embedded LIST fields get their own EmbeddedListField grid widget
  // — they're fillable, so NO_WIDGET_FIELD_TYPES's "embedded"
  // entry must not exempt them. A statically-`required: true` field
  // with no bound widget is also caught at boot
  // (validateNoWidgetRequiredField in boot-validator/screens-forms.ts).
  if (NO_WIDGET_FIELD_TYPES.includes(field.type) && !isEmbeddedListField(field)) return false;
  if (isPresent(record[spec.field])) return false;
  return !(
    unchangedFrom !== undefined && isUnchangedValue(record[spec.field], unchangedFrom[spec.field])
  );
}

// Only select fields map "" and null to their default on insert (selectFieldToZod);
// other types apply `.default()` to undefined only, so a user-cleared "" still fails there.
function isSelectWithDefault(field: FieldDefinition): boolean {
  return field.type === "select" && field.default !== undefined;
}

type FormRefinementCtx = z.core.$RefinementCtx;

// Embedded sub-field `requiredWhen` (e.g. checkpoints.0.finding) — the top-level
// conditions are already covered by isRequiredValueMissing.
function addEmbeddedRequirementIssues(
  ctx: FormRefinementCtx,
  entity: EntityDefinition,
  record: Record<string, unknown>,
  unchangedFrom: Readonly<Record<string, unknown>> | undefined,
  checkedFields: Readonly<Record<string, FieldDefinition>>,
): void {
  for (const path of findMissingConditionalRequirements(entity.fields, record, unchangedFrom)) {
    const segments = path.split(".");
    const root = segments[0];
    if (segments.length < 2 || root === undefined || !Object.hasOwn(checkedFields, root)) {
      continue;
    }
    ctx.addIssue({
      code: "custom",
      path: segments.map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment)),
      message: `"${path}" is required.`,
      params: { [I18N_KEY_PARAM]: REQUIRED_FIELD_I18N_KEY },
    });
  }
}

function addBeforeStartIssue(
  ctx: FormRefinementCtx,
  name: string,
  field: FieldDefinition,
  record: Record<string, unknown>,
  unchangedFrom: Readonly<Record<string, unknown>> | undefined,
): void {
  if (field.type !== "timestamp" || field.notBefore === undefined) return;
  const value = record[name];
  const start = record[field.notBefore];
  if (typeof value !== "string" || typeof start !== "string") return;
  // A stored pair the user left alone is not written, so it must not block the save.
  if (
    unchangedFrom !== undefined &&
    isUnchangedValue(value, unchangedFrom[name]) &&
    isUnchangedValue(start, unchangedFrom[field.notBefore])
  ) {
    return;
  }
  // The inputs have no seconds. An unparsable or empty value compares false and stays with the
  // other checks.
  const startMinute = Math.floor(Date.parse(start) / 60_000) * 60_000;
  if (!(Date.parse(value) < startMinute)) return;
  ctx.addIssue({
    code: "custom",
    path: [name],
    message: `"${name}" must not be before "${field.notBefore}".`,
    params: { [I18N_KEY_PARAM]: BEFORE_START_I18N_KEY },
  });
}

function addUnavailableOptionIssues(
  ctx: FormRefinementCtx,
  record: Record<string, unknown>,
  unchangedFrom: Readonly<Record<string, unknown>> | undefined,
  lockedSelectFields: Readonly<Record<string, FieldDefinition>>,
  selectFieldsToCheck: Readonly<Record<string, FieldDefinition>>,
): void {
  // Against `unchangedFrom` the helper still checks a stored value whose
  // discriminator changed — the server validates the merged row.
  for (const issue of findUnavailableSelectOptions(
    { ...lockedSelectFields, ...selectFieldsToCheck },
    record,
    unchangedFrom,
  )) {
    const lockedDef = lockedSelectFields[issue.field];
    const blockingRule =
      lockedDef !== undefined && lockedDef.type === "select"
        ? lockedDef.conditionalOptions?.find(
            (rule) => rule.options.includes(issue.value) && !evalFieldCondition(rule.when, record),
          )
        : undefined;
    const blamedField =
      blockingRule !== undefined
        ? (conditionLeaves(blockingRule.when).find((leaf) => !evalFieldCondition(leaf, record))
            ?.field ?? issue.field)
        : issue.field;
    ctx.addIssue({
      code: "custom",
      path: [blamedField],
      message: `"${blamedField}" is not available for the current selection.`,
      params: { [I18N_KEY_PARAM]: OPTION_NOT_AVAILABLE_I18N_KEY, allowed: issue.allowed },
    });
  }
}

// Client-side presence validation for the auto-wired entityEdit path —
// checks that every rendered required field HAS a value, not that the
// value has the right shape. Format/range/type validation stays server-
// authoritative (buildInsertSchema/buildUpdateSchema): the form-state
// representation of a value can diverge from the server-payload shape (e.g.
// money is `{amount,currency}`, not a bare number), so a format check here
// would either reject valid values or need per-representation branches that
// rot the moment either side changes.
//
// One `superRefine` instead of a per-field shape: a field-level `.refine()`
// wouldn't run at all for a key that's simply absent from `values` —
// `superRefine` sees the whole object and catches that case too.
// `.passthrough()` is load-bearing: the default `z.object({})` STRIPS every
// key (there's no declared shape), so `superRefine` would see an empty
// object regardless of what was actually submitted — every required field
// would misreport as missing.
//
// Iterates the screen's layout field specs, not `entity.fields` — `required`
// and `readOnly` are per-spec, evaluated against the current values the
// same way `view-model/edit.ts` resolves them for the rendered form. Not
// checked here: `visible`. `runValidate` already filters issues on hidden
// fields via `computeFieldStates(options.fields, …)` (form-state.ts),
// fed by `deriveFormFields(screen)` in render-edit.tsx.
//
// `verb` selects which `writeExcludedFields` list is skipped.
//
// `unchangedFrom` is for payloadMode "changes" (update): a field still equal to
// its loaded value never reaches the payload, so the server never presence-
// checks it — a legacy row with a now-required empty field must stay saveable
// when the user edits something else.
export function buildFormSchema(
  entity: EntityDefinition,
  screen: EntityEditScreenDefinition,
  verb: EditFormMode,
  unchangedFrom?: Readonly<Record<string, unknown>>,
): z.ZodType {
  const fields = layoutEditFields(screen);
  const excludedFromWrite = new Set(screen.writeExcludedFields?.[verb] ?? []);
  return z
    .object({})
    .passthrough()
    .superRefine((values, ctx) => {
      // `.passthrough()` types `values` as a plain object but doesn't declare
      // its keys — the runtime object always carries every form field.
      // @cast-boundary form-values
      const record = values as Record<string, unknown>;
      const selectFieldsToCheck: Record<string, FieldDefinition> = {};
      // The server validates the merged row, so a locked select still fails there; the
      // client reports it on the condition field the user can actually change.
      const lockedSelectFields: Record<string, FieldDefinition> = {};
      for (const spec of fields) {
        const field = entity.fields[spec.field];
        if (!field) continue;
        // Hidden on create, read-only on update: the user cannot resolve a presence error.
        if (excludedFromWrite.has(spec.field)) {
          lockedSelectFields[spec.field] = field;
          continue;
        }
        // Not operable by the user — a presence error would be unresolvable,
        // same reason as the NO_WIDGET_FIELD_TYPES check below.
        if (spec.readOnly !== undefined && evalFieldCondition(spec.readOnly, record)) {
          lockedSelectFields[spec.field] = field;
          continue;
        }
        selectFieldsToCheck[spec.field] = field;
        addBeforeStartIssue(ctx, spec.field, field, record, unchangedFrom);
        // On insert the server turns an empty select into its default, so a presence
        // error would block a value the user may leave empty.
        if (verb === "create" && isSelectWithDefault(field)) continue;
        if (!isRequiredValueMissing(spec, field, record, unchangedFrom)) continue;
        ctx.addIssue({
          code: "custom",
          path: [spec.field],
          message: `"${spec.field}" is required.`,
          // I18N_KEY_PARAM override, see packages/renderer/src/headless/form/zod-bridge.ts.
          params: { [I18N_KEY_PARAM]: REQUIRED_FIELD_I18N_KEY },
        });
      }
      addEmbeddedRequirementIssues(ctx, entity, record, unchangedFrom, selectFieldsToCheck);
      addUnavailableOptionIssues(
        ctx,
        record,
        unchangedFrom,
        lockedSelectFields,
        selectFieldsToCheck,
      );
    });
}

const isRequiredFieldIssue = (issue: z.core.$ZodIssue): boolean =>
  issue.code === "custom" && issue.params?.[I18N_KEY_PARAM] === REQUIRED_FIELD_I18N_KEY;

// Both schemas run on the same values: a caller-supplied schema adds rules instead of
// replacing the field-derived ones. A cleared required field shows only the field-derived message,
// the caller's one usually repeats it as a length rule.
// Not z.intersection: that would fail when the two parsed outputs cannot merge.
export function allOfSchemas(callerSchema: z.ZodType, fieldSchema: z.ZodType): z.ZodType {
  return z.unknown().superRefine((values, ctx) => {
    const fieldIssues = fieldSchema.safeParse(values).error?.issues ?? [];
    const clearedPaths = new Set(
      fieldIssues.filter(isRequiredFieldIssue).map(({ path }) => path.join(".")),
    );
    const callerIssues = (callerSchema.safeParse(values).error?.issues ?? []).filter(
      ({ path }) => !clearedPaths.has(path.join(".")),
    );
    for (const issue of [...callerIssues, ...fieldIssues]) ctx.addIssue(asCustomIssue(issue));
  });
}
