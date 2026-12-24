import type { MultiSelectFieldDef } from "@cosmicdrift/kumiko-types/fields";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_SELECT_IMAGE_RULES } from "./entity-select-image-rules.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";

// --- MultiSelect field validation ---
//
// options must be non-empty (otherwise the field cannot be used), and
// default — when set — must be a subset of options. Both conditions would
// also fail at runtime in the Zod schema; boot validation only provides
// the earliest clear error messages.
// Exhaustive over MultiSelectFieldDef["columns"] (the compiler flags a union
// change); the TS union is gone at runtime for JS/JSON-sourced definitions.
const CHECKBOX_COLUMN_COUNTS = { 1: true, 2: true, 3: true, 4: true } satisfies Record<
  NonNullable<MultiSelectFieldDef["columns"]>,
  true
>;

export function validateMultiSelectFields(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "multiSelect") continue;

      if (field.options.length === 0) {
        throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.multiSelectOptionsEmpty, {
          message: `MultiSelect field "${fieldName}" on entity "${entityName}" in feature "${feature.name}" has empty options. Add at least one option.`,
        });
      }

      const where = `MultiSelect field "${fieldName}" on entity "${entityName}"`;
      validateMultiSelectDefault(field, `${entityName}.${fieldName}`);
      if (field.display === "grouped") {
        throw bootRuleError(FORM_FIELD_RULES.groupedWithoutOptionsQuery, {
          message: `${where} sets display "grouped", which needs optionsQuery — entity fields have static options. Use another display.`,
        });
      }
      if (field.display === "checkboxes") validateCheckboxLayout(field, where);
      else assertNoCheckboxLayout(field, where);
    }
  }
}

function validateMultiSelectDefault(field: MultiSelectFieldDef, path: string): void {
  // skip: no default declared
  if (field.default === undefined) return;
  const validOptions = new Set<string>(field.options);
  for (const value of field.default) {
    if (!validOptions.has(value)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.multiSelectDefaultNotOption, {
        message: `MultiSelect default "${value}" on "${path}" is not a valid option. Valid: ${field.options.join(", ")}`,
      });
    }
  }
}

function validateCheckboxLayout(field: MultiSelectFieldDef, where: string): void {
  if (field.columns !== undefined && !(field.columns in CHECKBOX_COLUMN_COUNTS)) {
    throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.multiSelectColumnsInvalid, {
      message: `${where} has invalid columns "${field.columns}" — must be ${Object.keys(CHECKBOX_COLUMN_COUNTS).join(", ")}.`,
    });
  }
  if (field.maxRows !== undefined && (!Number.isInteger(field.maxRows) || field.maxRows < 1)) {
    throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.multiSelectMaxRowsInvalid, {
      message: `${where} has invalid maxRows "${field.maxRows}" — must be a positive integer.`,
    });
  }
}

function assertNoCheckboxLayout(field: MultiSelectFieldDef, where: string): void {
  for (const [option, rule] of [
    ["columns", ENTITY_SELECT_IMAGE_RULES.multiSelectColumnsWithoutCheckboxes],
    ["maxRows", ENTITY_SELECT_IMAGE_RULES.multiSelectMaxRowsWithoutCheckboxes],
  ] as const) {
    if (field[option] !== undefined) {
      throw bootRuleError(rule, {
        message: `${where} sets ${option}, which is only valid with display: "checkboxes".`,
      });
    }
  }
}
