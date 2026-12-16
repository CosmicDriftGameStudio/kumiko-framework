import type { FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { ActionFormScreenDefinition, FieldTextRef } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";

function assertActionFormKnownFields(
  featureName: string,
  screenId: string,
  fieldNames: ReadonlySet<string>,
  kind: FieldTextScreenKind,
  owner: string,
  named: readonly string[],
  rule: (typeof FORM_FIELD_RULES)[keyof typeof FORM_FIELD_RULES],
): void {
  for (const name of named) {
    if (fieldNames.has(name)) continue;
    throw bootRuleError(rule, {
      message: `[Feature ${featureName}] Screen "${screenId}" (${kind}) ${owner} names unknown field "${name}". Known fields: ${[...fieldNames].sort((a, b) => a.localeCompare(b)).join(", ")}`,
    });
  }
}

// resolveFieldText falls back to `otherwise` silently, so a misspelled key or an
// empty text would only show at runtime.
function validateByFieldTextRef(
  where: string,
  ref: Extract<FieldTextRef, { readonly byField: string }>,
  byFieldDef: FieldDefinition | undefined,
): void {
  const fail = (detail: string): never => {
    throw bootRuleError(FORM_FIELD_RULES.fieldTextByFieldInvalid, {
      message: `${where} ${detail}`,
    });
  };
  if (ref.otherwise === "") fail("has an empty otherwise text. Set the fallback i18n key.");
  const keyed = Object.entries(ref.keys);
  for (const [value, text] of keyed) {
    if (text === "") fail(`maps value "${value}" to an empty text. Set an i18n key.`);
  }
  // skip: only a static option list can be checked; optionsQuery options arrive at runtime
  if (byFieldDef?.type !== "select" || byFieldDef.optionsQuery !== undefined) return;
  for (const [value] of keyed) {
    if (byFieldDef.options.includes(value)) continue;
    fail(
      `keys "${value}", which is not an option of select field "${ref.byField}" (options: ${byFieldDef.options.join(", ")}).`,
    );
  }
}

type FieldTextScreenKind = "actionForm" | "secretMint";

// Structural so a secretMint (fieldDescriptions only) passes the same checks as an actionForm.
type FieldTextScreen = Pick<
  ActionFormScreenDefinition,
  "fields" | "fieldLabels" | "fieldDescriptions" | "fieldBadges" | "linkPrefillFields"
>;

export function validateActionFormFieldTexts(
  featureName: string,
  screenId: string,
  screen: FieldTextScreen,
  fieldNames: ReadonlySet<string>,
  kind: FieldTextScreenKind = "actionForm",
): void {
  const assertKnown = (
    owner: string,
    named: readonly string[],
    rule: (typeof FORM_FIELD_RULES)[keyof typeof FORM_FIELD_RULES],
  ) => assertActionFormKnownFields(featureName, screenId, fieldNames, kind, owner, named, rule);
  assertKnown(
    "fieldDescriptions",
    Object.keys(screen.fieldDescriptions ?? {}),
    FORM_FIELD_RULES.fieldDescriptionUnknownField,
  );
  for (const [owner, texts] of [
    ["fieldLabels", screen.fieldLabels],
    ["fieldDescriptions", screen.fieldDescriptions],
  ] as const) {
    for (const [fieldName, ref] of Object.entries(texts ?? {})) {
      if (typeof ref === "string") continue;
      if ("byField" in ref) {
        if (!fieldNames.has(ref.byField)) {
          throw bootRuleError(FORM_FIELD_RULES.fieldTextParamUnknownField, {
            message: `[Feature ${featureName}] Screen "${screenId}" (${kind}) ${owner}.${fieldName} byField names unknown field "${ref.byField}". Known fields: ${[...fieldNames].sort((a, b) => a.localeCompare(b)).join(", ")}`,
          });
        }
        validateByFieldTextRef(
          `[Feature ${featureName}] Screen "${screenId}" (${kind}) ${owner}.${fieldName}`,
          ref,
          screen.fields[ref.byField],
        );
        continue;
      }
      for (const param of Object.values(ref.params)) {
        if (fieldNames.has(param)) continue;
        throw bootRuleError(FORM_FIELD_RULES.fieldTextParamUnknownField, {
          message: `[Feature ${featureName}] Screen "${screenId}" (${kind}) ${owner}.${fieldName} param names unknown field "${param}". Known fields: ${[...fieldNames].sort((a, b) => a.localeCompare(b)).join(", ")}`,
        });
      }
    }
  }
  assertKnown(
    "fieldBadges",
    Object.keys(screen.fieldBadges ?? {}),
    FORM_FIELD_RULES.fieldBadgeUnknownField,
  );
  assertKnown(
    "linkPrefillFields",
    screen.linkPrefillFields ?? [],
    FORM_FIELD_RULES.linkPrefillUnknownField,
  );
}
