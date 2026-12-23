// conditionalOptions narrows a static select by the value of other fields of the entity.

import type { EntityDefinition, FieldDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { FieldConditionLeaf } from "@cosmicdrift/kumiko-types/screen";
import { conditionLeaves } from "../screen-helpers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { assertConditionShape } from "./condition-shape.ts";
import { ENTITY_SELECT_IMAGE_RULES } from "./entity-select-image-rules.ts";

type SelectField = Extract<FieldDefinition, { type: "select" }>;

type ConditionalSelect = {
  readonly where: string;
  readonly fieldName: string;
  readonly field: SelectField;
  readonly entity: EntityDefinition;
};

export function conditionComparisonValues(when: FieldConditionLeaf): readonly unknown[] {
  if ("eq" in when) return [when.eq];
  if ("ne" in when) return [when.ne];
  if ("in" in when) return when.in;
  return when.notIn;
}

export function validateEntitySelectConditionalOptions(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "select" || field.conditionalOptions === undefined) continue;
      const where = `[Feature ${feature.name}] Select field "${fieldName}" on entity "${entityName}"`;
      if (field.optionsQuery !== undefined) {
        throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalOptionsWithOptionsQuery, {
          message: `${where} combines conditionalOptions with optionsQuery — conditionalOptions filters the static options only. Remove either conditionalOptions or optionsQuery.`,
        });
      }
      validateRules({ where, fieldName, field, entity });
    }
  }
}

function validateRules(select: ConditionalSelect): void {
  const { where, field } = select;
  const ruleOfOption = new Map<string, number>();
  field.conditionalOptions?.forEach((rule, ruleIndex) => {
    const ruleLabel = `conditionalOptions[${ruleIndex}]`;
    if (rule.options.length === 0) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalOptionsRuleEmpty, {
        message: `${where} has an empty ${ruleLabel}.options — drop the rule.`,
      });
    }
    validateRuleOptions(select, ruleIndex, rule.options, ruleOfOption);
    assertConditionShape(`${where} ${ruleLabel}.when`, rule.when);
    for (const leaf of conditionLeaves(rule.when)) {
      validateConditionLeaf(select, ruleLabel, leaf);
    }
  });
}

function validateRuleOptions(
  { where, field }: ConditionalSelect,
  ruleIndex: number,
  options: readonly string[],
  ruleOfOption: Map<string, number>,
): void {
  const ruleLabel = `conditionalOptions[${ruleIndex}]`;
  for (const option of options) {
    // `ruleOfOption` collects across rules: an option may belong to one rule only.
    if (!field.options.includes(option)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalOptionUnknown, {
        message: `${where} lists "${option}" in ${ruleLabel} which is not in options (${field.options.join(", ")}).`,
      });
    }
    const otherRule = ruleOfOption.get(option);
    if (otherRule !== undefined) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalOptionDuplicate, {
        message: `${where} lists "${option}" in conditionalOptions[${otherRule}] and ${ruleLabel} — an option may belong to one rule only. Remove the option from one of the rules.`,
      });
    }
    ruleOfOption.set(option, ruleIndex);
    if (option === field.default) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalOptionDefault, {
        message: `${where} has default "${option}" inside ${ruleLabel} — the default must be available unconditionally.`,
      });
    }
  }
}

function validateConditionLeaf(
  { where, fieldName, entity }: ConditionalSelect,
  ruleLabel: string,
  leaf: FieldConditionLeaf,
): void {
  const conditionField = leaf.field;
  if (conditionField === fieldName) {
    throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalWhenOwnField, {
      message: `${where} has ${ruleLabel}.when on its own field. Make the condition depend on a different field.`,
    });
  }
  if (!(conditionField in entity.fields)) {
    throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalWhenUnknownField, {
      message: `${where} has ${ruleLabel}.when.field "${conditionField}" which is not a field of the entity. Use an existing field of the entity in when.field.`,
    });
  }
  const conditionFieldDef = entity.fields[conditionField];
  // skip: only select-like fields have a closed set of values to compare against
  if (conditionFieldDef?.type !== "select" && conditionFieldDef?.type !== "multiSelect") return;
  const conditionOptions: readonly string[] = conditionFieldDef.options;
  for (const value of conditionComparisonValues(leaf)) {
    if (typeof value !== "string" || !conditionOptions.includes(value)) {
      throw bootRuleError(ENTITY_SELECT_IMAGE_RULES.conditionalWhenValueNotOption, {
        message: `${where} has ${ruleLabel}.when value "${String(value)}" which is not an option of "${conditionField}" (${conditionOptions.join(", ")}).`,
      });
    }
  }
}
