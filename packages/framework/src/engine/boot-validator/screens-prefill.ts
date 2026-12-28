import { compareByCodepoint } from "../../utils/compare.ts";
import { isFieldsEditSection, normalizeEditField, sectionFieldSpecs } from "../screen-helpers.ts";
import type {
  ActionFormScreenDefinition,
  EditLayout,
  RowFieldExtractor,
  ScreenDefinition,
  SecretMintScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";

export function rowFieldExtractorKeys(params: RowFieldExtractor): readonly string[] {
  return "pick" in params ? params.pick : Object.keys(params.map);
}

// Mirrors the renderer's navigate: an explicit entityId, or a same-entity
// entityEdit target (row["id"] auto-fill), opens UPDATE mode, which ignores params.
export function readsNavigateParamsAsFormPrefill(
  target: ScreenDefinition,
  explicitEntityId: string | undefined,
  sourceScreenEntity: string | undefined,
): boolean {
  if (target.type === "actionForm" || target.type === "secretMint") return true;
  if (target.type !== "entityEdit") return false;
  if (explicitEntityId !== undefined) return false;
  return sourceScreenEntity === undefined || target.entity !== sourceScreenEntity;
}

export function renderedEditFieldNames(sections: EditLayout["sections"]): ReadonlySet<string> {
  return new Set(
    sections
      .filter(isFieldsEditSection)
      .flatMap(sectionFieldSpecs)
      .map((spec) => normalizeEditField(spec).field),
  );
}

export function isSensitiveOrPasswordField(field: object | undefined): boolean {
  return (
    field !== undefined &&
    (("sensitive" in field && field.sensitive === true) ||
      ("writeOnly" in field && field.writeOnly === true) ||
      ("format" in field && field.format === "password"))
  );
}

export function validateDrawerPrefillKeys(
  where: string,
  targetLabel: "drawer-target" | "navigate-target",
  targetScreenId: string,
  target: ActionFormScreenDefinition | SecretMintScreenDefinition,
  params: RowFieldExtractor,
): void {
  const renderedFieldNames = renderedEditFieldNames(target.layout.sections);
  for (const fieldName of rowFieldExtractorKeys(params)) {
    // A `load` form reads only the record id from these params, never a value.
    const load = target.type === "actionForm" ? target.load : undefined;
    // `id` stays valid next to a declared idParam: resolveActionFormRecordId falls back to it.
    if (load !== undefined && (fieldName === "id" || fieldName === load.idParam)) continue;
    if (!Object.hasOwn(target.fields, fieldName)) {
      throw bootRuleError(SCREEN_ACTION_RULES.prefillParamUnknownField, {
        message:
          `${where} params prefills "${fieldName}", which ${targetLabel} "${targetScreenId}" does not declare as a ` +
          `field — the renderer would drop it and leave the form empty. Target fields: ` +
          `${Object.keys(target.fields).sort(compareByCodepoint).join(", ") || "(none)"}.`,
      });
    }
    if (isSensitiveOrPasswordField(target.fields[fieldName])) {
      throw bootRuleError(SCREEN_ACTION_RULES.prefillParamSensitiveField, {
        message:
          `${where} params prefills "${fieldName}", which ${targetLabel} "${targetScreenId}" marks as ` +
          `sensitive or password — the renderer never prefills those fields and would leave the form empty. Remove that param or prefill a non-sensitive field.`,
      });
    }
    if (!renderedFieldNames.has(fieldName)) {
      throw bootRuleError(SCREEN_ACTION_RULES.prefillParamNotRendered, {
        message:
          `${where} params prefills "${fieldName}", which ${targetLabel} "${targetScreenId}" does not render in ` +
          `its layout — the renderer only prefills fields the layout shows and would drop it.`,
      });
    }
  }
}
