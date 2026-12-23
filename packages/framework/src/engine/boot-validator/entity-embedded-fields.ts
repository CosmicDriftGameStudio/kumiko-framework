import type { EmbeddedFieldDef } from "@cosmicdrift/kumiko-types/fields";
import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { validateEmbeddedListMetadata } from "./entity-embedded-list.ts";
import { ENTITY_REFERENCE_EMBEDDED_RULES } from "./entity-reference-embedded-rules.ts";
import { type ReferenceLookup, validateReferenceTarget } from "./entity-reference-target.ts";

const VALID_EMBEDDED_SUB_TYPES = new Set([
  "text",
  "number",
  "boolean",
  "date",
  "money",
  "decimal",
  "select",
  "reference",
  "timestamp",
  "images",
  "files",
]);

// 15 is where 10^scale exhausts a double's integer range — beyond it the
// scale check in the write schema could no longer hold.
function isValidEmbeddedDecimalScale(scale: number): boolean {
  return Number.isInteger(scale) && scale >= 0 && scale <= 15;
}

export function validateEmbeddedFields(
  feature: FeatureDefinition,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
): void {
  const lookup = { feature, featureMap, queryHandlers };
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "embedded") continue;

      if (!field.schema || Object.keys(field.schema).length === 0) {
        throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedSchemaEmpty, {
          message: `Embedded field "${fieldName}" on entity "${entityName}" in feature "${feature.name}" has an empty schema. Declare at least one sub-field in the embedded schema.`,
        });
      }
      for (const [subName, subField] of Object.entries(field.schema)) {
        const site = { entityName, fieldPath: `${fieldName}.${subName}` };
        validateEmbeddedSubField(site, subField, lookup);
      }

      validateEmbeddedListMetadata({ fieldName, entityName, field, entity });
    }
  }
}

function validateEmbeddedSubField(
  { entityName, fieldPath }: { readonly entityName: string; readonly fieldPath: string },
  subField: EmbeddedFieldDef["schema"][string],
  lookup: ReferenceLookup,
): void {
  if (!VALID_EMBEDDED_SUB_TYPES.has(subField.type)) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedSubFieldTypeInvalid, {
      message: `Embedded field "${fieldPath}" on entity "${entityName}" has invalid type "${subField.type}". Allowed: ${[...VALID_EMBEDDED_SUB_TYPES].join(", ")}`,
    });
  }
  if (subField.type === "decimal" && !isValidEmbeddedDecimalScale(subField.scale)) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedDecimalScaleInvalid, {
      message: `Embedded field "${fieldPath}" on entity "${entityName}" has invalid scale ${subField.scale}. Must be an integer between 0 and 15.`,
    });
  }
  if (subField.type === "select" && subField.options.length === 0) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedSelectOptionsEmpty, {
      message: `Embedded field "${fieldPath}" on entity "${entityName}" has empty options. Add at least one option.`,
    });
  }
  // A nested reference needs the same checks as a top-level one — skipped, the
  // Combobox crashes at runtime just the same.
  if (subField.type === "reference") {
    validateReferenceTarget(
      {
        entityName,
        fieldPath,
        refString: subField.entity,
        labelField: subField.labelField,
        optionsQuery: subField.optionsQuery,
      },
      lookup,
    );
  }
}
