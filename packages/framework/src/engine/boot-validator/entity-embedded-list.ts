import type { EmbeddedFieldDef, EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_REFERENCE_EMBEDDED_RULES } from "./entity-reference-embedded-rules.ts";

export type EmbeddedList = {
  readonly fieldName: string;
  readonly entityName: string;
  readonly field: EmbeddedFieldDef;
  readonly entity: EntityDefinition;
};

const NUMERIC_EMBEDDED_SUB_TYPES = new Set(["number", "money", "decimal"]);

export function validateEmbeddedListMetadata(list: EmbeddedList): void {
  validateEmbeddedListBounds(list);
  assertListOptionsOnlyOnList(list);
  validateEmbeddedDerivedCells(list);
  validateEmbeddedTotalsColumns(list);
  validateEmbeddedTotalsMatch(list);
}

function assertListOptionsOnlyOnList({ fieldName, entityName, field }: EmbeddedList): void {
  // skip: a list field may carry every list option
  if (field.multiple === true) return;
  const { minItems, maxItems, derived, totals, totalsMatch } = field;
  const listOptions = [minItems, maxItems, derived, totals, totalsMatch];
  if (listOptions.every((option) => option === undefined)) return;
  throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedListOptionsOnNonList, {
    message: `Embedded field "${fieldName}" on entity "${entityName}" sets minItems/maxItems/derived/totals/totalsMatch, which is only valid on an embedded LIST field (multiple: true).`,
  });
}

function validateEmbeddedListBounds({ fieldName, entityName, field }: EmbeddedList): void {
  if (field.minItems !== undefined && field.minItems < 0) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedMinItemsNegative, {
      message: `Embedded-list field "${fieldName}" on entity "${entityName}" has invalid minItems ${field.minItems}. Must be >= 0.`,
    });
  }
  if (field.maxItems !== undefined && field.maxItems < 1) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedMaxItemsTooSmall, {
      message: `Embedded-list field "${fieldName}" on entity "${entityName}" has invalid maxItems ${field.maxItems}. Must be >= 1.`,
    });
  }
  if (
    field.minItems !== undefined &&
    field.maxItems !== undefined &&
    field.minItems > field.maxItems
  ) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedMinItemsAboveMax, {
      message: `Embedded-list field "${fieldName}" on entity "${entityName}" has minItems ${field.minItems} greater than maxItems ${field.maxItems}. Set minItems at or below maxItems.`,
    });
  }
  // required:true means "at least one row" (schema-builder.ts falls back to
  // minItems:1 for that); an explicit minItems:0 would silently win over
  // that and let a required list submit empty — reject the contradiction
  // instead of picking one side of it for the caller.
  if (field.required === true && field.minItems === 0) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedRequiredMinItemsZero, {
      message: `Embedded-list field "${fieldName}" on entity "${entityName}" sets required:true and minItems:0 — these contradict each other. Drop minItems (defaults to 1) or set required:false.`,
    });
  }
}

function validateEmbeddedDerivedCells({ fieldName, entityName, field }: EmbeddedList): void {
  // skip: no derived cells declared — nothing to validate
  if (field.derived === undefined) return;
  for (const [derivedName, derivedDef] of Object.entries(field.derived)) {
    if (!(derivedName in field.schema)) {
      throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedDerivedCellNotInSchema, {
        message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a derived cell "${derivedName}" that is not a sub-field in its schema. Add the sub-field to the schema or remove the derived cell.`,
      });
    }
    if (derivedDef.op === "percent" && derivedDef.from.length !== 2) {
      throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedPercentNeedsTwoSources, {
        message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a derived cell "${derivedName}" with op "percent", which needs exactly two sources (base, rate).`,
      });
    }
    for (const sourceName of derivedDef.from) {
      if (!(sourceName in field.schema)) {
        throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedDerivedSourceUnknown, {
          message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a derived cell "${derivedName}" reading unknown sub-field "${sourceName}". Read only sub-fields that exist in the schema.`,
        });
      }
      if (sourceName in field.derived) {
        throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedDerivedSourceIsDerived, {
          message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a derived cell "${derivedName}" reading derived sub-field "${sourceName}". Read only stored sub-fields, not other derived cells.`,
        });
      }
    }
  }
}

function validateEmbeddedTotalsColumns({ fieldName, entityName, field }: EmbeddedList): void {
  // skip: no totals columns declared — nothing to validate
  if (field.totals === undefined) return;
  for (const total of field.totals) {
    if (typeof total !== "string" && total.from.length === 0) {
      throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedTotalsFromEmpty, {
        message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a totals entry "${total.label}" with an empty "from". List at least one number, money or decimal sub-field.`,
      });
    }
    for (const totalName of typeof total === "string" ? [total] : total.from) {
      const totalSubField = field.schema[totalName];
      if (!totalSubField || !NUMERIC_EMBEDDED_SUB_TYPES.has(totalSubField.type)) {
        throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedTotalsNotNumeric, {
          message: `Embedded-list field "${fieldName}" on entity "${entityName}" lists "${totalName}" in totals, but it is not a number/money/decimal sub-field. List only number, money or decimal sub-fields in totals.`,
        });
      }
    }
  }
}

function validateEmbeddedTotalsMatch({ fieldName, entityName, field, entity }: EmbeddedList): void {
  // skip: no totalsMatch declared — nothing to validate
  if (field.totalsMatch === undefined) return;
  for (const [subFieldName, siblingFieldName] of Object.entries(field.totalsMatch)) {
    const subField = field.schema[subFieldName];
    if (subField?.type !== "money") {
      throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedTotalsMatchKeyNotMoney, {
        message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a totalsMatch entry for "${subFieldName}", which is not a money sub-field in its schema. Use a money sub-field as the totalsMatch key.`,
      });
    }
    const siblingField = entity.fields[siblingFieldName];
    if (siblingField?.type !== "money") {
      throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.embeddedTotalsMatchSiblingNotMoney, {
        message: `Embedded-list field "${fieldName}" on entity "${entityName}" has a totalsMatch entry mapping "${subFieldName}" to sibling field "${siblingFieldName}", which is not a money field on entity "${entityName}". Map it to a money field of the entity.`,
      });
    }
  }
}
