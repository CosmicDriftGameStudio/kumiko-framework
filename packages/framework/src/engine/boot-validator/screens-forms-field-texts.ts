import type { ActionFormScreenDefinition } from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { FORM_FIELD_RULES } from "./screens-forms-rules.ts";

function assertActionFormKnownFields(
  featureName: string,
  screenId: string,
  fieldNames: ReadonlySet<string>,
  owner: string,
  named: readonly string[],
  rule: (typeof FORM_FIELD_RULES)[keyof typeof FORM_FIELD_RULES],
): void {
  for (const name of named) {
    if (fieldNames.has(name)) continue;
    throw bootRuleError(rule, {
      message: `[Feature ${featureName}] Screen "${screenId}" (actionForm) ${owner} names unknown field "${name}". Known fields: ${[...fieldNames].sort().join(", ")}`,
    });
  }
}

export function validateActionFormFieldTexts(
  featureName: string,
  screenId: string,
  screen: ActionFormScreenDefinition,
  fieldNames: ReadonlySet<string>,
): void {
  const assertKnown = (
    owner: string,
    named: readonly string[],
    rule: (typeof FORM_FIELD_RULES)[keyof typeof FORM_FIELD_RULES],
  ) => assertActionFormKnownFields(featureName, screenId, fieldNames, owner, named, rule);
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
        if (fieldNames.has(ref.byField)) continue;
        throw bootRuleError(FORM_FIELD_RULES.fieldTextParamUnknownField, {
          message: `[Feature ${featureName}] Screen "${screenId}" (actionForm) ${owner}.${fieldName} byField names unknown field "${ref.byField}". Known fields: ${[...fieldNames].sort().join(", ")}`,
        });
      }
      for (const param of Object.values(ref.params)) {
        if (fieldNames.has(param)) continue;
        throw bootRuleError(FORM_FIELD_RULES.fieldTextParamUnknownField, {
          message: `[Feature ${featureName}] Screen "${screenId}" (actionForm) ${owner}.${fieldName} param names unknown field "${param}". Known fields: ${[...fieldNames].sort().join(", ")}`,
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
