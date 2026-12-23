import type { QueryHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import { compareByCodepoint } from "../../utils/compare.ts";
import { parseRefTarget } from "../parse-ref-target.ts";
import { QnTypes, qualifyEntityName } from "../qualified-name.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_REFERENCE_EMBEDDED_RULES } from "./entity-reference-embedded-rules.ts";
import { featurePlace } from "./place.ts";
import { assertNotDispatchOnlyQuery } from "./query-refs.ts";

/** What a reference field is resolved against. */
export type ReferenceLookup = {
  readonly feature: FeatureDefinition;
  readonly featureMap: ReadonlyMap<string, FeatureDefinition>;
  readonly queryHandlers: ReadonlyMap<string, QueryHandlerDef>;
};

export type ReferenceDeclaration = {
  readonly entityName: string;
  /** "accountId", or "lines.accountId" for a sub-field of an embedded field. */
  readonly fieldPath: string;
  readonly refString: string;
  readonly labelField: string | undefined;
  readonly optionsQuery: string | undefined;
};

type ResolvedTarget = ReturnType<typeof resolveTargetEntity>;

// Self-references (entity → same entity) are allowed.
export function validateReferenceFields(
  feature: FeatureDefinition,
  featureMap: ReadonlyMap<string, FeatureDefinition>,
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
): void {
  const lookup = { feature, featureMap, queryHandlers };
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "reference") continue;
      validateReferenceTarget(
        {
          entityName,
          fieldPath: fieldName,
          refString: field.entity,
          labelField: field.labelField,
          optionsQuery: field.optionsQuery,
        },
        lookup,
      );
    }
  }
}

// Shared by top-level reference fields and reference sub-fields of an embedded field.
export function validateReferenceTarget(
  declaration: ReferenceDeclaration,
  lookup: ReferenceLookup,
): void {
  const where = `${featurePlace(lookup.feature.name)} Reference field "${declaration.fieldPath}" on entity "${declaration.entityName}"`;
  const target = resolveTargetEntity(where, declaration.refString, lookup);
  assertLabelFieldExists(where, declaration.labelField, target);
  assertTargetListHandler(where, target);
  // The checks above still apply when optionsQuery is set: optionsQuery only
  // replaces the picker's option list, while list cells keep resolving the
  // UUID through `<targetFeature>:query:<targetEntity>:list`
  // (use-reference-lookup).
  validateReferenceOptionsQuery(where, declaration.optionsQuery, lookup.queryHandlers);
}

// A target in another feature needs an explicit "<feature>:<entity>" prefix.
function resolveTargetEntity(
  where: string,
  refString: string,
  { feature, featureMap }: ReferenceLookup,
) {
  const target = parseRefTarget(refString, feature.name);
  const targetFeature = featureMap.get(target.featureName);
  if (!targetFeature) {
    const knownFeatures = [...featureMap.keys()].sort(compareByCodepoint).join(", ");
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceUnknownFeature, {
      message:
        `${where} targets unknown feature "${target.featureName}" via "${refString}". ` +
        `Known features: ${knownFeatures}.`,
    });
  }
  const targetEntity = targetFeature.entities?.[target.entityName];
  if (!targetEntity) {
    const known =
      Object.keys(targetFeature.entities ?? {})
        .sort(compareByCodepoint)
        .join(", ") || "(none)";
    const location =
      target.featureName === feature.name
        ? `in this feature`
        : `in feature "${target.featureName}"`;
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceUnknownEntity, {
      message:
        `${where} targets unknown entity "${target.entityName}" ${location}. ` +
        `Known entities: ${known}.`,
    });
  }
  return { ...target, feature: targetFeature, entity: targetEntity };
}

function assertLabelFieldExists(
  where: string,
  labelField: string | undefined,
  target: ResolvedTarget,
): void {
  // skip: no labelField declared
  if (labelField === undefined) return;
  const knownFields = Object.keys(target.entity.fields);
  // "id" always exists, even without an explicit field definition (PK).
  if (labelField === "id" || knownFields.includes(labelField)) return;
  throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceUnknownLabelField, {
    message:
      `${where} references labelField "${labelField}" which does not exist on entity ` +
      `"${target.entityName}". Known fields: ${[...knownFields, "id"].sort(compareByCodepoint).join(", ")}.`,
  });
}

// The renderer fires `<targetFeature>:query:<targetEntity>:list` on Combobox open
// (use-reference-lookup, ReferenceInput); without a handler that's a 404 on first click.
function assertTargetListHandler(where: string, target: ResolvedTarget): void {
  // defaultEntityQueryHandler names are stored short as "<entity>:list".
  const shortName = `${target.entityName}:list`;
  const listHandler = target.feature.queryHandlers[shortName];
  if (listHandler === undefined) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceTargetWithoutListHandler, {
      message:
        `${where} targets entity "${target.entityName}" but no list-query-handler is registered ` +
        `there. Add r.queryHandler(defineEntityListHandler("${target.entityName}", ` +
        `${target.entityName}Entity)) to feature "${target.featureName}", or pick a ` +
        `different label/entity.`,
    });
  }
  assertNotDispatchOnlyQuery(
    listHandler,
    qualifyEntityName(target.featureName, QnTypes.query, shortName),
    () => `${where} target list`,
  );
}

// The picker may source its options from a query handler instead of
// the referenced entity's table. A typo'd QN would only surface as a 404 on
// first Combobox open, so it is pinned at boot — same treatment as
// `DashboardFilterDefinition.optionsQuery` (boot-validator/query-refs.ts).
function validateReferenceOptionsQuery(
  where: string,
  optionsQuery: string | undefined,
  queryHandlers: ReadonlyMap<string, QueryHandlerDef>,
): void {
  // skip: a field without optionsQuery keeps the entity-table option source.
  if (optionsQuery === undefined) return;
  if (optionsQuery.length === 0) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceOptionsQueryEmpty, {
      message: `${where} has an empty optionsQuery. Drop the property or name a query handler.`,
    });
  }
  if (!queryHandlers.has(optionsQuery)) {
    throw bootRuleError(ENTITY_REFERENCE_EMBEDDED_RULES.referenceOptionsQueryUnregistered, {
      message:
        `${where} declares optionsQuery "${optionsQuery}" which is not a registered query-handler. ` +
        `Check the QN spelling (expected "<feature>:query:<short>") and that the handler ` +
        `is declared via r.queryHandler(...).`,
    });
  }
  assertNotDispatchOnlyQuery(
    queryHandlers.get(optionsQuery),
    optionsQuery,
    () => `${where} optionsQuery`,
  );
}
