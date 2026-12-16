import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { conditionFields } from "../screen-helpers.ts";
import type { EditFieldSpec } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { isSensitiveOrPasswordField } from "./screens-actions.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";

// `{ field }` affixes and fillAction params read live form values, so every
// name must be a field of the same form — a typo would otherwise render no
// affix or send an undefined param without a hint.
export function validateFieldFormRefs(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  formFieldNames: ReadonlySet<string>,
): void {
  assertAssistFieldRefs(where, fieldSpec, formFieldNames);
  assertAffixFieldRefs(where, fieldSpec, formFieldNames);
  assertFillActionFieldRefs(where, fieldSpec, formFieldNames);
}

function assertAssistFieldRefs(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  formFieldNames: ReadonlySet<string>,
): void {
  if (fieldSpec.valueChips !== undefined && !formFieldNames.has(fieldSpec.valueChips.from)) {
    throw bootRuleError(FORM_FIELD_RULES.valueChipsUnknownField, {
      message: `${where} valueChips.from "${fieldSpec.valueChips.from}" is not a field of this form. Known fields: ${[...formFieldNames].sort().join(", ")}`,
    });
  }
  for (const contextField of fieldSpec.aiAssist?.contextFields ?? []) {
    if (!formFieldNames.has(contextField)) {
      throw bootRuleError(FORM_FIELD_RULES.aiAssistContextFieldUnknown, {
        message: `${where} aiAssist.contextFields names unknown field "${contextField}" — it must be another field of the same form.`,
      });
    }
  }
}

function assertAffixFieldRefs(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  formFieldNames: ReadonlySet<string>,
): void {
  const affixes = [
    ["prefix", fieldSpec.prefix],
    ["suffix", fieldSpec.suffix],
  ] as const;
  for (const [prop, affix] of affixes) {
    if (affix === undefined || typeof affix === "string") continue;
    if (!formFieldNames.has(affix.field)) {
      throw bootRuleError(FORM_FIELD_RULES.affixUnknownField, {
        message: `${where} ${prop} references unknown field "${affix.field}" — it must be another field of the same form.`,
      });
    }
  }
}

function assertFillActionFieldRefs(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  formFieldNames: ReadonlySet<string>,
): void {
  const { params, visible } = fieldSpec.fillAction ?? {};
  const paramFields =
    params === undefined ? [] : "pick" in params ? params.pick : Object.values(params.map);
  const visibleFields =
    visible === undefined || typeof visible === "boolean" ? [] : conditionFields(visible);
  const sources = [
    ...paramFields.map((name) => ({ option: "params", name })),
    ...visibleFields.map((name) => ({ option: "visible", name })),
  ];
  for (const { option, name } of sources) {
    if (!formFieldNames.has(name)) {
      throw bootRuleError(FORM_FIELD_RULES.fillActionUnknownField, {
        message: `${where} fillAction.${option} reads unknown field "${name}" — it must be a field of the same form.`,
      });
    }
  }
}

// The fill button writes a plain text or numeric query result into the field;
// a secret value must never be filled from a query response.
const FILL_ACTION_FIELD_TYPES: readonly string[] = ["text", "number", "decimal", "bigInt", "date"];
const AI_ASSIST_FIELD_TYPES: readonly string[] = ["text", "longText"];
const VALUE_CHIPS_FIELD_TYPES: readonly string[] = ["number", "decimal", "bigInt", "money"];
const EMPTY_LABEL_FIELD_TYPES: readonly string[] = ["select", "reference"];

function validateAssistTargets(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  fieldDef: { readonly type: string } | undefined,
): void {
  // skip: the field is unknown (reported elsewhere)
  if (fieldDef === undefined) return;
  const { aiAssist, valueChips, editor } = fieldSpec;
  if (editor !== undefined) {
    if (fieldDef.type !== "longText") {
      throw bootRuleError(FORM_FIELD_RULES.editorFieldType, {
        message: `${where} editor "${editor}" needs a longText field, not "${fieldDef.type}".`,
      });
    }
    if (fieldSpec.fillAction !== undefined || valueChips !== undefined) {
      throw bootRuleError(FORM_FIELD_RULES.editorFieldType, {
        message: `${where} editor "${editor}" cannot be combined with fillAction or valueChips; they target a plain input.`,
      });
    }
  }
  if (valueChips !== undefined && !VALUE_CHIPS_FIELD_TYPES.includes(fieldDef.type)) {
    throw bootRuleError(FORM_FIELD_RULES.valueChipsFieldType, {
      message: `${where} valueChips needs a ${VALUE_CHIPS_FIELD_TYPES.join(", ")} field, not "${fieldDef.type}".`,
    });
  }
  if (fieldSpec.emptyLabel !== undefined && !EMPTY_LABEL_FIELD_TYPES.includes(fieldDef.type)) {
    throw bootRuleError(FORM_FIELD_RULES.emptyLabelFieldType, {
      message: `${where} emptyLabel needs a ${EMPTY_LABEL_FIELD_TYPES.join(" or ")} field, not "${fieldDef.type}".`,
    });
  }
  if (aiAssist === undefined) return;
  validateAiAssistTarget(where, aiAssist, fieldDef);
}

function validateAiAssistTarget(
  where: string,
  aiAssist: NonNullable<Exclude<EditFieldSpec, string>["aiAssist"]>,
  fieldDef: { readonly type: string },
): void {
  if (!AI_ASSIST_FIELD_TYPES.includes(fieldDef.type)) {
    throw bootRuleError(FORM_FIELD_RULES.aiAssistFieldType, {
      message: `${where} aiAssist needs a text or longText field, not "${fieldDef.type}".`,
    });
  }
  if (isSensitiveOrPasswordField(fieldDef)) {
    throw bootRuleError(FORM_FIELD_RULES.aiAssistSensitiveField, {
      message: `${where} aiAssist targets a sensitive, writeOnly or password field. Remove aiAssist.`,
    });
  }
  if ((aiAssist.chips ?? []).length === 0 && aiAssist.prompt === undefined) {
    throw bootRuleError(FORM_FIELD_RULES.aiAssistEmpty, {
      message: `${where} aiAssist has neither chips nor a prompt.`,
    });
  }
  if (aiAssist.resultField.trim() === "") {
    throw bootRuleError(FORM_FIELD_RULES.aiAssistResultFieldEmpty, {
      message: `${where} aiAssist.resultField is empty. Name the query result key that holds the text.`,
    });
  }
  if (aiAssist.prompt !== undefined && aiAssist.prompt.param.trim() === "") {
    throw bootRuleError(FORM_FIELD_RULES.aiAssistPromptParamEmpty, {
      message: `${where} aiAssist.prompt.param is empty. Name the query payload key for the typed instruction.`,
    });
  }
  for (const chip of aiAssist.chips ?? []) {
    if (chip.label.trim() === "" || Object.keys(chip.params).length === 0) {
      throw bootRuleError(FORM_FIELD_RULES.aiAssistChipInvalid, {
        message: `${where} aiAssist chip "${chip.label}" needs a label and at least one param.`,
      });
    }
  }
}

export function validateFillActionTarget(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  fieldDef: { readonly type: string } | undefined,
): void {
  validateAssistTargets(where, fieldSpec, fieldDef);
  // skip: no fill action, or the field is unknown (reported elsewhere)
  if (fieldSpec.fillAction === undefined || fieldDef === undefined) return;
  if (!FILL_ACTION_FIELD_TYPES.includes(fieldDef.type)) {
    throw bootRuleError(FORM_FIELD_RULES.fillActionFieldType, {
      message:
        `${where} fillAction needs a ${FILL_ACTION_FIELD_TYPES.join(", ")} field, not "${fieldDef.type}". ` +
        `Remove fillAction or use a fitting field type.`,
    });
  }
  if (isSensitiveOrPasswordField(fieldDef)) {
    throw bootRuleError(FORM_FIELD_RULES.fillActionSensitiveField, {
      message:
        `${where} fillAction targets a sensitive, writeOnly or password field — a query result is ` +
        `never written into those. Remove fillAction.`,
    });
  }
}

function isSingleLineTextField(fieldDef: { readonly type: string } | undefined): boolean {
  return fieldDef !== undefined && fieldDef.type === "text" && !propertyOf(fieldDef, "multiline");
}

function validateOptionDescriptions(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  fieldDef: { readonly type: string } | undefined,
): void {
  const descriptions = fieldSpec.optionDescriptions;
  // skip: nothing declared, or the field is unknown (reported elsewhere)
  if (descriptions === undefined || fieldDef === undefined) return;
  if (fieldDef.type !== "multiSelect" || propertyOf(fieldDef, "display") !== "checkboxes") {
    throw bootRuleError(FORM_FIELD_RULES.optionDescriptionsFieldType, {
      message:
        `${where} optionDescriptions needs a multiSelect field with display: "checkboxes", ` +
        `not "${fieldDef.type}". Remove optionDescriptions or use a fitting field.`,
    });
  }
  const options: unknown = propertyOf(fieldDef, "options");
  // skip: options come from a query, there is nothing to check the keys against
  if (!Array.isArray(options) || options.length === 0) return;
  for (const value of Object.keys(descriptions)) {
    if (!options.includes(value)) {
      throw bootRuleError(FORM_FIELD_RULES.optionDescriptionsUnknownOption, {
        message:
          `${where} optionDescriptions has key "${value}", which is not an option of the field. ` +
          `Options: ${options.join(", ")}`,
      });
    }
  }
}

function validateCodeRequest(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  fieldDef: { readonly type: string } | undefined,
  fieldDefs: Readonly<Record<string, { readonly type: string }>>,
  allWriteHandlerQns: ReadonlySet<string>,
): void {
  const codeRequest = fieldSpec.codeRequest;
  // skip: no code request, or the field is unknown (reported elsewhere)
  if (codeRequest === undefined || fieldDef === undefined) return;
  if (!isSingleLineTextField(fieldDef)) {
    throw bootRuleError(FORM_FIELD_RULES.codeRequestFieldType, {
      message:
        `${where} codeRequest needs a single-line text field, not "${fieldDef.type}"` +
        `${fieldDef.type === "text" ? " with multiline" : ""}. Remove codeRequest or use a fitting field.`,
    });
  }
  if (!allWriteHandlerQns.has(codeRequest.handler)) {
    throw bootRuleError(FORM_FIELD_RULES.codeRequestHandlerUnregistered, {
      message:
        `${where} codeRequest.handler "${codeRequest.handler}" is not a registered write-handler. ` +
        `Check the QN spelling (expected "<feature>:write:<short>").`,
    });
  }
  if (codeRequest.resultField.trim() === "") {
    throw bootRuleError(FORM_FIELD_RULES.codeRequestResultField, {
      message: `${where} codeRequest.resultField is empty. Name the key of the handler result that holds the code.`,
    });
  }
  if (!isSingleLineTextField(fieldDefs[codeRequest.targetField])) {
    throw bootRuleError(FORM_FIELD_RULES.codeRequestTargetField, {
      message:
        `${where} codeRequest.targetField "${codeRequest.targetField}" is not a single-line text ` +
        `field of this form. Known fields: ${Object.keys(fieldDefs).sort().join(", ")}`,
    });
  }
}

/** optionDescriptions and codeRequest of one field; called next to validateFillActionTarget. */
export function validateFieldExtrasByType(
  where: string,
  fieldSpec: Exclude<EditFieldSpec, string>,
  fieldDefs: Readonly<Record<string, { readonly type: string }>>,
  allWriteHandlerQns: ReadonlySet<string>,
): void {
  const fieldDef = fieldDefs[fieldSpec.field];
  validateOptionDescriptions(where, fieldSpec, fieldDef);
  validateCodeRequest(where, fieldSpec, fieldDef, fieldDefs, allWriteHandlerQns);
}
