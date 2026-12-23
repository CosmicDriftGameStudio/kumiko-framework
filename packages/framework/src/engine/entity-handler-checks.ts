import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { AgentHandlerHints } from "@cosmicdrift/kumiko-types/handlers";
import { bootRuleError } from "./boot-validator/boot-rule.ts";
import { DEFINITION_HANDLER_RULES } from "./boot-validator/definition-handlers-rules.ts";
import { instructionFieldNames } from "./instruction-fields.ts";

export const WRITE_VERBS = ["create", "update", "delete", "restore"] as const;
export const QUERY_VERBS = ["list", "detail"] as const;

export type WriteVerb = (typeof WRITE_VERBS)[number];
export type QueryVerb = (typeof QUERY_VERBS)[number];

export function parseHandlerName<TVerb extends string>(
  name: string,
  validVerbs: readonly TVerb[],
): { entityName: string; verb: TVerb } {
  const colonIdx = name.indexOf(":");
  if (colonIdx < 0) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.nameWithoutColon, {
      message: `Handler name "${name}" must use the "<entity>:<verb>" pattern (e.g. "note:create").`,
    });
  }
  const entityName = name.slice(0, colonIdx);
  const verbCandidate = name.slice(colonIdx + 1);
  if (!entityName) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.nameMissingEntity, {
      message: `Handler name "${name}" is missing the entity part before the colon.`,
    });
  }
  const verbs = validVerbs as readonly string[]; // @cast-boundary engine-bridge
  if (!verbs.includes(verbCandidate)) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.verbUnknown, {
      message: `Unknown verb "${verbCandidate}" in handler name "${name}". Standard verbs: ${validVerbs.join("/")}. For custom verbs use the explicit r.writeHandler / r.queryHandler form.`,
    });
  }
  return { entityName, verb: verbCandidate as TVerb }; // @cast-boundary engine-bridge
}

function isInTotalsMatchPair(entity: EntityDefinition, fieldName: string): boolean {
  return Object.entries(entity.fields).some(
    ([name, field]) =>
      field.type === "embedded" &&
      field.totalsMatch !== undefined &&
      (name === fieldName || Object.values(field.totalsMatch).includes(fieldName)),
  );
}

// A create/update handler can write a field flagged readAsInstruction: true if:
// update — the field isn't in excludeFields; create — the field isn't excluded,
// or is excluded but has a default (applyDefaults writes it regardless, so the
// define-time floor must match what the executor gate will see at runtime).
function writableInstructionFields(
  verb: "create" | "update",
  entity: EntityDefinition,
  excludedFields: readonly string[],
): readonly string[] {
  return instructionFieldNames(entity).filter((fieldName) => {
    if (!excludedFields.includes(fieldName)) return true;
    if (verb !== "create") return false;
    const field = entity.fields[fieldName];
    return field !== undefined && "default" in field && field.default !== undefined;
  });
}

// delete on an entity without softDelete hard-purges the row, and create/update
// handlers writing a readAsInstruction field are irreversible in effect (a
// revert doesn't undo a run that already read the value) — the agent risk gate
// only protects either case if this handler resolves to "high".
export function resolveEntityWriteAgentHints(
  name: string,
  verb: WriteVerb,
  entity: EntityDefinition,
  agent: AgentHandlerHints | undefined,
  excludedFields: readonly string[],
): AgentHandlerHints | undefined {
  const isIrreversibleDelete = verb === "delete" && !entity.softDelete;
  const instructionFields =
    verb === "create" || verb === "update"
      ? writableInstructionFields(verb, entity, excludedFields)
      : [];
  if (!isIrreversibleDelete && instructionFields.length === 0) return agent;
  if (agent?.risk !== undefined && agent.risk !== "high") {
    const reason = isIrreversibleDelete
      ? "delete on an entity without softDelete is irreversible"
      : `it writes field(s) ${instructionFields.join(", ")} flagged readAsInstruction: true`;
    throw bootRuleError(DEFINITION_HANDLER_RULES.agentRiskNotHigh, {
      message: `"${name}": ${reason} — agent.risk must be "high" (got "${agent.risk}").`,
    });
  }
  return { ...agent, risk: "high" };
}

export function assertExcludableFields(
  name: string,
  verb: WriteVerb,
  entity: EntityDefinition,
  excludedFields: readonly string[],
): void {
  if (excludedFields.length > 0 && verb !== "create" && verb !== "update") {
    throw bootRuleError(DEFINITION_HANDLER_RULES.excludeFieldsVerbUnsupported, {
      message: `"${name}": excludeFields only applies to create and update handlers.`,
    });
  }
  for (const fieldName of excludedFields) {
    const field = entity.fields[fieldName];
    if (!field) throw unknownExcludedField(name, fieldName);
    if (isInTotalsMatchPair(entity, fieldName)) {
      throw bootRuleError(DEFINITION_HANDLER_RULES.excludeFieldsTotalsPair, {
        message: `"${name}": excludeFields cannot name "${fieldName}" — it is part of a totalsMatch pair, which must be written together.`,
      });
    }
    const isRequired = "required" in field && field.required === true;
    const hasDefault = "default" in field && field.default !== undefined;
    if (verb === "create" && isRequired && !hasDefault) {
      throw bootRuleError(DEFINITION_HANDLER_RULES.excludeFieldsRequiredWithoutDefault, {
        message: `"${name}": excludeFields cannot name "${fieldName}" — it is required without a default, so no row could ever be created.`,
      });
    }
  }
}

export function assertListExcludableFields(
  name: string,
  verb: QueryVerb,
  entity: EntityDefinition,
  excludedFields: readonly string[],
): void {
  if (verb !== "list" && excludedFields.length > 0) {
    throw bootRuleError(DEFINITION_HANDLER_RULES.excludeFieldsVerbUnsupported, {
      message: `"${name}": excludeFields only applies to create, update and list handlers.`,
    });
  }
  for (const fieldName of excludedFields) {
    if (!entity.fields[fieldName]) throw unknownExcludedField(name, fieldName);
  }
}

function unknownExcludedField(name: string, fieldName: string) {
  return bootRuleError(DEFINITION_HANDLER_RULES.excludeFieldsUnknownField, {
    message: `"${name}": excludeFields names unknown field "${fieldName}".`,
  });
}
