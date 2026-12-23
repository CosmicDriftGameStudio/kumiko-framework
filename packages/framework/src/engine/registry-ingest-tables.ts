import type { StoreTableEntry } from "@cosmicdrift/kumiko-types/feature";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  MultiStreamProjectionDefinition,
  ProjectionDefinition,
} from "@cosmicdrift/kumiko-types/projection";
import { isOneOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { resolveTableName } from "../db/entity-table-meta.ts";
import { projectionSourcesOf, qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

const MSP_RUN_IN = ["api", "worker", "both"] as const;

type Declaration<T> = {
  readonly featureName: string;
  readonly name: string;
  readonly definition: T;
};

// Two owners of one physical table would emit CREATE TABLE twice, or one projection replaces the other.
export function claimEntityTable(
  state: RegistryState,
  { featureName, name: entityName, definition: entity }: Declaration<EntityDefinition>,
): void {
  const physical = resolveTableName(entityName, entity, undefined);
  const clash = state.physicalTableOwners.get(physical);
  if (clash?.kind === "store") {
    throw new Error(
      `Entity "${entityName}" (feature "${featureName}") has physical table "${physical}" which ` +
        `collides with r.storeTable("${physical}") (feature "${clash.featureName}"). ` +
        `Pick a different tableName — both would emit CREATE TABLE "${physical}".`,
    );
  }
  if (clash?.kind === "entity") {
    throw new Error(
      `Entity "${entityName}" (feature "${featureName}") has physical table "${physical}" which ` +
        `collides with entity "${clash.owner}" (feature "${clash.featureName}"). ` +
        `Pick a different tableName — both would project into "${physical}".`,
    );
  }
  state.physicalTableOwners.set(physical, { kind: "entity", owner: entityName, featureName });
}

export function populateProjectionsAndTables(
  state: RegistryState,
  feature: FeatureDefinition,
): void {
  for (const [name, definition] of Object.entries(feature.projections ?? {})) {
    registerProjection(state, { featureName: feature.name, name, definition });
  }
  for (const [name, definition] of Object.entries(feature.multiStreamProjections ?? {})) {
    registerMultiStreamProjection(state, { featureName: feature.name, name, definition });
  }
  for (const [name, definition] of Object.entries(feature.storeTables ?? {})) {
    registerStoreTable(state, { featureName: feature.name, name, definition });
  }
}

// Indexed by source entity so the event-store-executor finds matching projections in O(1) per write.
function registerProjection(
  state: RegistryState,
  { featureName, name, definition }: Declaration<ProjectionDefinition>,
): void {
  const qualified = qualify(featureName, "projection", name);
  if (state.projectionMap.has(qualified)) {
    throw new Error(`Duplicate projection: "${qualified}" (registered by multiple features)`);
  }
  const stored = { ...definition, name: qualified };
  state.projectionMap.set(qualified, stored);
  for (const source of projectionSourcesOf(definition)) {
    state.projectionsBySource.getOrInsertComputed(source, () => []).push(stored);
  }
}

// Shares the name space of single-stream projections.
function registerMultiStreamProjection(
  state: RegistryState,
  { featureName, name, definition }: Declaration<MultiStreamProjectionDefinition>,
): void {
  const qualified = qualify(featureName, "projection", name);
  if (state.projectionMap.has(qualified) || state.multiStreamProjectionMap.has(qualified)) {
    throw new Error(`Duplicate projection: "${qualified}" (registered by multiple features)`);
  }
  // The RunIn type already forbids other values; this catches config-driven or plugin-built MSPs.
  const runIn = propertyOf(definition, "runIn");
  if (runIn !== undefined && !isOneOf(MSP_RUN_IN, runIn)) {
    throw new Error(
      `Invalid runIn "${String(runIn)}" on MSP "${qualified}" — must be "api", "worker", or "both".`,
    );
  }
  state.multiStreamProjectionMap.set(qualified, { ...definition, name: qualified });
  state.multiStreamProjectionFeatureMap.set(qualified, featureName);
}

// Store tables have no event stream, so their short name is the unprefixed, global key.
function registerStoreTable(state: RegistryState, declared: Declaration<StoreTableEntry>): void {
  const { featureName, name: storeName, definition } = declared;
  const existing = state.storeTableMap.get(storeName);
  if (existing) {
    throw new Error(
      `Store-table "${storeName}" registered by both feature "${existing.featureName}" and ` +
        `"${featureName}". Pick a feature-prefixed name to disambiguate.`,
    );
  }
  const physicalClash = state.physicalTableOwners.get(storeName);
  if (physicalClash?.kind === "entity") {
    throw new Error(
      `Store-table "${storeName}" (feature "${featureName}") collides with the physical ` +
        `table of entity "${physicalClash.owner}" (feature "${physicalClash.featureName}"). ` +
        `Pick a different tableName — both would emit CREATE TABLE "${storeName}".`,
    );
  }
  assertPiiEncryptedOnWrite(declared);
  state.physicalTableOwners.set(storeName, { kind: "store", owner: storeName, featureName });
  state.storeTableMap.set(storeName, { ...definition, featureName });
}

function assertPiiEncryptedOnWrite(declared: Declaration<StoreTableEntry>): void {
  const { featureName, name: storeName, definition } = declared;
  const piiFields = definition.meta.piiSubjectFields ?? [];
  if (piiFields.length > 0 && !definition.piiEncryptedOnWrite) {
    throw new Error(
      `Store-table "${storeName}" (feature "${featureName}") has PII-annotated fields ` +
        `(${piiFields.join(", ")}) but direct writes bypass the executor's PII encryption. ` +
        `Encrypt those fields before every insert/update (encryptPiiFieldValues) and declare ` +
        `{ piiEncryptedOnWrite: true }, or drop the subject annotations.`,
    );
  }
}
