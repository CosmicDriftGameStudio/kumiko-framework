// Boot checks on entity verbs: their names and the state transitions they perform.

import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_STRUCTURE_RULES } from "./entity-structure-rules.ts";

const LIFECYCLE_VERB_NAMES = new Set(["created", "updated", "deleted", "restored", "forgotten"]);
const ENTITY_VERB_NAME = /^[a-z][a-zA-Z0-9]*$/;

export function validateEntityVerbs(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [verbName, def] of Object.entries(entity.verbs ?? {})) {
      const where = `Verb "${verbName}" on entity "${entityName}" in feature "${feature.name}"`;
      if (LIFECYCLE_VERB_NAMES.has(verbName)) {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbReservedName, {
          message: `${where} is a lifecycle verb; rename it.`,
        });
      }
      if (!ENTITY_VERB_NAME.test(verbName)) {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbInvalidName, {
          message: `${where} must match ${ENTITY_VERB_NAME.source}.`,
        });
      }
      if (def.transition) validateVerbTransition(where, entity, def.transition);
    }
  }
}

function validateVerbTransition(
  where: string,
  entity: EntityDefinition,
  transition: NonNullable<NonNullable<EntityDefinition["verbs"]>[string]["transition"]>,
): void {
  const { field: fieldName, from: fromStates, to } = transition;
  const field = entity.fields[fieldName];
  if (field?.type !== "select") {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbTransitionField, {
      message: `${where} has a transition on "${fieldName}", which is ${field ? `of type "${field.type}"` : "not a field of the entity"} (must be a select field).`,
    });
  }
  if (fromStates.length === 0) {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbTransitionState, {
      message: `${where} has an empty "from" list on "${fieldName}".`,
    });
  }
  const validOptions = new Set<string>(field.options);
  for (const state of [...fromStates, to]) {
    if (!validOptions.has(state)) {
      throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbTransitionState, {
        message: `${where} uses "${state}" on "${fieldName}", which is not a valid option. Valid: ${[...validOptions].join(", ")}`,
      });
    }
  }
  const allowedMap = entity.transitions?.[fieldName];
  // skip: the field declares no transition map to agree with
  if (!allowedMap) return;
  for (const from of fromStates) {
    if (!(allowedMap[from] ?? []).includes(to)) {
      throw bootRuleError(ENTITY_STRUCTURE_RULES.entityVerbTransitionState, {
        message: `${where} moves "${from}" → "${to}" on "${fieldName}", which entity.transitions does not allow.`,
      });
    }
  }
}
