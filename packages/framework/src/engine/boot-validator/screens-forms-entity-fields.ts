import { type EntityDefinition, NO_WIDGET_FIELD_TYPES } from "@cosmicdrift/kumiko-types/fields";
import { compareByCodepoint } from "../../utils/compare.ts";
import type { EditFieldSpec } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { screenPlace } from "./place.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";
import type { ScreenSite } from "./screens-nav-targets.ts";

function assertKnownSubFields(
  where: string,
  option: string,
  cells: readonly string[] | undefined,
  schema: Readonly<Record<string, unknown>>,
): void {
  for (const cell of cells ?? []) {
    if (schema[cell] === undefined) {
      throw bootRuleError(FORM_FIELD_RULES.embeddedListUnknownSubField, {
        message:
          `${where} embeddedList.${option} names "${cell}", which is not a sub-field ` +
          `(known: ${Object.keys(schema).sort(compareByCodepoint).join(", ")}).`,
      });
    }
  }
}

function assertCardHiddenCellsReadOnly(
  where: string,
  cardHiddenCells: readonly string[] | undefined,
  readOnlyCells: readonly string[] | undefined,
): void {
  for (const cell of cardHiddenCells ?? []) {
    if (readOnlyCells?.includes(cell) !== true) {
      throw bootRuleError(FORM_FIELD_RULES.embeddedListCardHiddenEditable, {
        message:
          `${where} embeddedList.cardHiddenCells names "${cell}", which is editable; ` +
          `only read-only cells (readOnlyCells) can be hidden on cards, otherwise phone users cannot fill it.`,
      });
    }
  }
}

type EntityField = EntityDefinition["fields"][string];
type EditFieldObjectSpec = Exclude<EditFieldSpec, string>;

// `embeddedList` and `prefill` only make sense on field types that support them;
// a misplaced spec would otherwise be a silent no-op.
export function validateEditFieldExtras(
  site: ScreenSite,
  entityDef: EntityDefinition,
  fieldSpec: EditFieldObjectSpec,
): void {
  const { featureName, screenId } = site;
  const fieldDef = entityDef.fields[fieldSpec.field];
  // skip: the field name is not on the entity, other checks report unknown fields
  if (fieldDef === undefined) return;
  const where = `${screenPlace(featureName, screenId)} (entityEdit) field "${fieldSpec.field}"`;
  validateEmbeddedListSpec(where, fieldDef, fieldSpec.embeddedList);
  validatePrefill(where, fieldDef, fieldSpec.prefill);
}

function validateEmbeddedListSpec(
  where: string,
  fieldDef: EntityField,
  listSpec: EditFieldObjectSpec["embeddedList"],
): void {
  // skip: no embeddedList declared
  if (listSpec === undefined) return;
  if (fieldDef.type !== "embedded" || fieldDef.multiple !== true) {
    throw bootRuleError(FORM_FIELD_RULES.embeddedListOnNonListField, {
      message:
        `${where} sets embeddedList, which only applies to an embedded list ` +
        `(createEmbeddedListField); the field is type "${fieldDef.type}". Remove embeddedList or point it at an embedded list field.`,
    });
  }
  assertKnownSubFields(where, "readOnlyCells", listSpec.readOnlyCells, fieldDef.schema);
  assertKnownSubFields(where, "cardHiddenCells", listSpec.cardHiddenCells, fieldDef.schema);
  assertCardHiddenCellsReadOnly(where, listSpec.cardHiddenCells, listSpec.readOnlyCells);
}

export function validatePrefill(
  where: string,
  fieldDef: { readonly type: string },
  prefill: EditFieldObjectSpec["prefill"],
): void {
  // skip: no prefill declared
  if (prefill === undefined) return;
  if (prefill.kind === "today") {
    if (prefill.addDays !== undefined && !Number.isInteger(prefill.addDays)) {
      throw bootRuleError(FORM_FIELD_RULES.prefillTodayNeedsDate, {
        message: `${where} prefill "today" addDays must be a whole number.`,
      });
    }
    if (fieldDef.type !== "date") {
      throw bootRuleError(FORM_FIELD_RULES.prefillTodayNeedsDate, {
        message: `${where} prefill "today" needs a date field; the field is type "${fieldDef.type}". Use a date field or a different prefill.`,
      });
    }
    // skip: today carries no property, nothing further to check
    return;
  }
  const allowsUserId = fieldDef.type === "text" || fieldDef.type === "reference";
  if (prefill.property === "id" ? !allowsUserId : fieldDef.type !== "text") {
    throw bootRuleError(FORM_FIELD_RULES.prefillCurrentUserFieldType, {
      message:
        `${where} prefill currentUser.${prefill.property} does not fit a field of type ` +
        `"${fieldDef.type}" (displayName and email need text; id needs text or a reference). Use a fitting field type or a different prefill property.`,
    });
  }
}

// A field type in NO_WIDGET_FIELD_TYPES renders read-only on the auto-wired
// entityEdit path — a required field the user can never fill would
// block every save. Only the statically-resolvable case is caught here: a
// literal `required: true` (screen-spec override or entity-level default).
// A dynamic FieldCondition depends on runtime form values and can't be
// evaluated at boot; buildFormSchema() silently skips presence-checking it.
export function validateNoWidgetRequiredField(
  site: ScreenSite,
  entityDef: EntityDefinition,
  fieldSpec: Exclude<EditFieldSpec, string>,
): void {
  const { featureName, screenId } = site;
  const fieldDef = entityDef.fields[fieldSpec.field];
  // skip: field doesn't exist or its type already has a widget — nothing to validate.
  if (fieldDef === undefined || !NO_WIDGET_FIELD_TYPES.includes(fieldDef.type)) return;
  // Embedded LIST fields (`multiple: true`) get their own EmbeddedListField
  // grid widget — only plain (non-list) embedded has no widget.
  const isEmbeddedList = fieldDef.type === "embedded" && fieldDef.multiple === true;
  // skip: list variant has a widget — not the no-widget case this guard targets.
  if (isEmbeddedList) return;
  // skip: already read-only by spec — no fillable widget needed regardless of type.
  if (fieldSpec.readOnly === true) return;
  const entityRequired = "required" in fieldDef && fieldDef.required === true;
  const isStaticallyRequired =
    fieldSpec.required === undefined ? entityRequired : fieldSpec.required === true;
  // skip: not required — a read-only widget-less field is fine to leave empty.
  if (!isStaticallyRequired) return;
  throw bootRuleError(FORM_FIELD_RULES.requiredFieldWithoutWidget, {
    message:
      `${screenPlace(featureName, screenId)} (entityEdit) field "${fieldSpec.field}" is ` +
      `type "${fieldDef.type}", which renders read-only on the auto-wired entityEdit path — a ` +
      `required field the user could never fill would block every save. Set required: false, ` +
      `move the field to a custom-component section, or drop the required constraint.`,
  });
}
