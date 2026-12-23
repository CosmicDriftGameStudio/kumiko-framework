import { assertCrossTenantFilesCarryNoReadRule } from "./boot-validator/cross-tenant-file-read.ts";
import { isReadRestrictedField } from "./field-access.ts";
import { normalizeAccessEntry, restrictsAccess } from "./ownership.ts";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

type FeatureQueryHandler = NonNullable<FeatureDefinition["queryHandlers"]>[string];

// Must run before extension processing: extension preSave hooks need the mappings.
export function populateHandlerEntityMappings(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    for (const [handlerName, entityName] of Object.entries(feature.handlerEntityMappings ?? {})) {
      const writeQn = qualify(feature.name, "write", handlerName);
      const queryQn = qualify(feature.name, "query", handlerName);
      if (state.writeHandlerMap.has(writeQn)) {
        state.handlerEntityMap.set(writeQn, entityName);
      }
      if (state.queryHandlerMap.has(queryQn)) {
        state.handlerEntityMap.set(queryQn, entityName);
      }
    }
  }
}

// extendSchema fields are merged into entityMap only, so the feature's entities come from there.
function featureWithExtensionFields(
  state: RegistryState,
  feature: FeatureDefinition,
): FeatureDefinition {
  return {
    ...feature,
    entities: Object.fromEntries(
      Object.entries(feature.entities ?? {}).map(([name, entity]) => [
        name,
        state.entityMap.get(name) ?? entity,
      ]),
    ),
  };
}

export function validateCrossTenantFileReadWithExtensionFields(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    const { entities } = featureWithExtensionFields(state, feature);
    for (const [entityName, entity] of Object.entries(entities ?? {})) {
      assertCrossTenantFilesCarryNoReadRule(feature.name, entityName, entity);
    }
  }
}

// Without an entity mapping, field-level access checks are silently skipped (security gap).
export function validateFieldAccessHandlersAreEntityMapped(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    const withExtensionFields = featureWithExtensionFields(state, feature);
    if (hasFieldAccessRules(withExtensionFields)) assertWriteHandlersEntityMapped(state, feature);

    for (const query of Object.entries(feature.queryHandlers ?? {})) {
      assertQueryHandlerEntityBinding(state, withExtensionFields, query);
    }
  }
}

function hasFieldAccessRules(feature: FeatureDefinition): boolean {
  return Object.values(feature.entities ?? {}).some((entity) =>
    Object.values(entity.fields).some(
      (field) =>
        restrictsAccess(normalizeAccessEntry(field.access?.read)) ||
        restrictsAccess(normalizeAccessEntry(field.access?.write)),
    ),
  );
}

/** True if a field of any entity in the feature is stripped or masked for some readers. */
function hasReadRestrictedFields(feature: FeatureDefinition): boolean {
  return Object.values(feature.entities ?? {}).some((entity) =>
    Object.values(entity.fields).some(isReadRestrictedField),
  );
}

function assertWriteHandlersEntityMapped(state: RegistryState, feature: FeatureDefinition): void {
  for (const handlerName of Object.keys(feature.writeHandlers ?? {})) {
    const qualified = qualify(feature.name, "write", handlerName);
    if (!state.handlerEntityMap.has(qualified)) {
      throw new Error(
        `Write handler "${qualified}" is not mapped to any entity, but feature "${feature.name}" has field-level access rules. ` +
          `Name must follow "entity:verb" convention (e.g. "user:create") or use create/update/delete on a matching entity.`,
      );
    }
  }
}

function assertQueryHandlerEntityBinding(
  state: RegistryState,
  feature: FeatureDefinition,
  [name, handler]: readonly [string, FeatureQueryHandler],
): void {
  const qualified = qualify(feature.name, "query", name);
  if (handler.resultEntity !== undefined && !state.entityMap.has(handler.resultEntity)) {
    throw new Error(
      `Query handler "${qualified}" resultEntity "${handler.resultEntity}" is not a registered entity.`,
    );
  }
  if (name.includes(":")) {
    // Query handlers with a colon must resolve (typo protection).
    const isEntityMapped = state.handlerEntityMap.has(qualified);
    if (hasFieldAccessRules(feature) && !isEntityMapped) {
      throw new Error(
        `Query handler "${qualified}" looks entity-bound but no matching entity exists. ` +
          `Either fix the entity name, or use a name without colons for standalone queries.`,
      );
    }
    // skip: an entity-mapped handler is covered by the field-access checks
    if (isEntityMapped) return;
  }
  if (hasReadRestrictedFields(feature) && declaresNoResultShape(handler)) {
    throw new Error(
      `Query handler "${qualified}" returns data of feature "${feature.name}", whose entities have read-restricted or writeOnly fields, but declares no resultEntity. ` +
        `Set resultEntity to the entity whose rows it returns, or unfilteredResult: { reason } when it returns no entity rows.`,
    );
  }
}

function declaresNoResultShape(handler: FeatureQueryHandler): boolean {
  return handler.resultEntity === undefined && handler.unfilteredResult === undefined;
}
