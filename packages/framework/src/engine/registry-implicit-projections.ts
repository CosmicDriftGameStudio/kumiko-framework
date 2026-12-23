import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  EntityProjectionExtension,
  ProjectionDefinition,
  ProjectionRowIdOf,
  SingleStreamApplyFn,
} from "@cosmicdrift/kumiko-types/projection";
import { applyEntityEvent } from "../db/apply-entity-event.ts";
import { extractTableName } from "../db/dialect.ts";
import { entityReadsSystemRows } from "../db/entity-table-meta.ts";
import { markExecutorManagedTable } from "../db/executor-managed-tables.ts";
import { buildEntityTable, declareSystemRowsReadable } from "../db/table-builder.ts";
import { tableNameOf } from "../db/table-introspection.ts";
import {
  projectionSourcesOf,
  qualify,
  type RegistryState,
  resolveBackingTable,
} from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

export const IMPLICIT_PROJECTION_SUFFIX = "-entity" as const;

export function buildImplicitProjections(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  for (const feature of features) {
    assertExtendedEntitiesDeclared(feature);
    for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
      const implicit = buildImplicitProjection(feature, entityName, entity);
      const merged = mergeExplicitProjectionsIntoImplicit(
        implicit,
        explicitProjectionsOnSameTable(state, implicit),
        feature.entityProjectionExtensions?.[entityName] ?? [],
      );
      registerImplicitProjection(state, entityName, merged);
    }
  }
}

// A typo'd entity name would vanish silently and the extension's events be wiped on rebuild.
function assertExtendedEntitiesDeclared(feature: FeatureDefinition): void {
  for (const extEntity of Object.keys(feature.entityProjectionExtensions ?? {})) {
    if (!feature.entities?.[extEntity]) {
      throw new Error(
        `[Feature ${feature.name}] extendEntityProjection("${extEntity}"): no r.entity ` +
          `with that name in this feature. Declare the entity first — the extension ` +
          `merges into its implicit projection.`,
      );
    }
  }
}

function explicitProjectionsOnSameTable(
  state: RegistryState,
  implicit: ProjectionDefinition,
): readonly ProjectionDefinition[] {
  const implicitTableName = extractTableName(implicit.table);
  return [...state.projectionMap.values()].filter(
    (p) => p.isImplicit !== true && tableNameOf(p.table) === implicitTableName,
  );
}

function registerImplicitProjection(
  state: RegistryState,
  entityName: string,
  projection: ProjectionDefinition,
): void {
  if (state.projectionMap.has(projection.name)) {
    throw new Error(
      `Implicit projection "${projection.name}" kollidiert mit einer explizit registrierten r.projection. ` +
        `Implicit-Projections werden für jede r.entity mit "-entity"-Suffix angelegt — ` +
        `benenne deine explicit projection um (z.B. "<entity>-summary") um die Kollision aufzulösen.`,
    );
  }
  state.projectionMap.set(projection.name, projection);
  state.projectionsBySource.getOrInsertComputed(entityName, () => []).push(projection);
  // Kept apart from projectionsBySource: callers of that index expect one entity projection per stream.
  for (const source of projection.extraSources ?? []) {
    state.entityProjectionsByExtensionSource.getOrInsertComputed(source, () => []).push(projection);
  }
}

// Live writes (EventStoreExecutor) and rebuild replay both go through applyEntityEvent, so they
// cannot diverge (implicit-projection-equivalence.integration.ts).
function buildImplicitProjection(
  feature: FeatureDefinition,
  entityName: string,
  entity: EntityDefinition,
): ProjectionDefinition {
  const name = qualify(feature.name, "projection", `${entityName}${IMPLICIT_PROJECTION_SUFFIX}`);
  const extensions = feature.entityProjectionExtensions?.[entityName] ?? [];
  const entityTable = prepareEntityTable(feature, entityName, entity);
  const apply = lifecycleApplies(entityName, entity, async (event, tx) => {
    await applyEntityEvent(event, entityTable, entity, tx);
  });
  addExtensionApplies(name, apply, extensions);
  const { extraSources, extraSourceRowIds } = collectExtensionSources(name, entityName, extensions);
  return {
    name,
    source: entityName,
    ...(extraSources.length > 0 && { extraSources }),
    ...(Object.keys(extraSourceRowIds).length > 0 && { extraSourceRowIds }),
    table: entityTable,
    apply,
    isImplicit: true,
  };
}

// The backing table (r.entity's `backingTable`) is the one table object shared by executor
// writes, rebuild replay, test-push and collectTableMetas, which keeps test-push == generate.
function prepareEntityTable(
  feature: FeatureDefinition,
  entityName: string,
  entity: EntityDefinition,
): ProjectionDefinition["table"] {
  const backingTable = feature.entityTables?.[entityName];
  const entityTable =
    backingTable !== undefined
      ? resolveBackingTable(entityName, entity, backingTable)
      : buildEntityTable({ ...entity, name: entityName });
  // Push paths read the table's own meta, so the reference-data-derived flag must land there too.
  if (entityReadsSystemRows(feature, entityName, entity)) {
    declareSystemRowsReadable(entityTable);
  }
  markExecutorManagedTable(entityTable, { entityName, entity });
  return entityTable;
}

function lifecycleApplies(
  entityName: string,
  entity: EntityDefinition,
  handler: SingleStreamApplyFn,
): Record<string, SingleStreamApplyFn> {
  const verbs = [
    "created",
    "updated",
    "deleted",
    // forget/purge (Art. 17) hard-deletes even softDelete rows; every entity needs it so the
    // erasure replays on rebuild.
    "forgotten",
    ...(entity.softDelete ? ["restored"] : []),
    ...Object.keys(entity.verbs ?? {}),
  ];
  return Object.fromEntries(verbs.map((verb) => [`${entityName}.${verb}`, handler]));
}

// A collision with a lifecycle apply or another extension is an authoring bug, never an overwrite.
function addExtensionApplies(
  projectionName: string,
  apply: Record<string, SingleStreamApplyFn>,
  extensions: readonly EntityProjectionExtension[],
): void {
  for (const ext of extensions) {
    for (const [eventType, fn] of Object.entries(ext.apply)) {
      if (apply[eventType]) {
        throw new Error(
          `Implicit projection "${projectionName}": extendEntityProjection apply-key "${eventType}" ` +
            `collides with an existing handler (entity lifecycle apply or another extension).`,
        );
      }
      apply[eventType] = fn;
    }
  }
}

// Explicit projections on the entity table run live inline, but the rebuild only
// replays the implicit projection — without this merge a rebuild loses their
// columns. Keys of an extendEntityProjection win: apps register those applies twice on purpose.
function mergeExplicitProjectionsIntoImplicit(
  implicit: ProjectionDefinition,
  explicitOnSameTable: readonly ProjectionDefinition[],
  extensions: readonly EntityProjectionExtension[],
): ProjectionDefinition {
  if (explicitOnSameTable.length === 0) return implicit;
  const extensionApplyKeys = new Set(extensions.flatMap((ext) => Object.keys(ext.apply)));
  const apply: Record<string, SingleStreamApplyFn> = { ...implicit.apply };
  for (const explicit of explicitOnSameTable) {
    for (const [eventType, fn] of Object.entries(explicit.apply)) {
      if (extensionApplyKeys.has(eventType)) continue;
      const previous = apply[eventType];
      apply[eventType] = previous ? runInOrder(previous, fn) : fn;
    }
  }
  const explicitSources = explicitOnSameTable.flatMap((explicit) =>
    [...projectionSourcesOf(explicit), ...(explicit.extraSources ?? [])].filter(
      (source) => source !== implicit.source,
    ),
  );
  const extraSources = [...new Set([...(implicit.extraSources ?? []), ...explicitSources])];
  return { ...implicit, apply, ...(extraSources.length > 0 && { extraSources }) };
}

function runInOrder(first: SingleStreamApplyFn, second: SingleStreamApplyFn): SingleStreamApplyFn {
  return async (event, tx, table) => {
    await first(event, tx, table);
    await second(event, tx, table);
  };
}

function assertRowIdOfSources(
  projectionName: string,
  entityName: string,
  ext: EntityProjectionExtension,
): void {
  // skip: extension maps no rowIdOf, nothing to validate
  if (ext.rowIdOf === undefined) return;
  const sources = ext.sources ?? [];
  if (sources.length === 0) {
    throw new Error(
      `Implicit projection "${projectionName}": extendEntityProjection declares rowIdOf without ` +
        `\`sources\` — rowIdOf maps events of the declared sources to row ids.`,
    );
  }
  if (sources.includes(entityName)) {
    throw new Error(
      `Implicit projection "${projectionName}": extendEntityProjection rowIdOf cannot apply to the ` +
        `entity's own stream "${entityName}" — host-stream rows are keyed by the aggregate id.`,
    );
  }
}

function collectExtensionSources(
  projectionName: string,
  entityName: string,
  extensions: readonly EntityProjectionExtension[],
): { extraSources: string[]; extraSourceRowIds: Record<string, ProjectionRowIdOf> } {
  const extraSourceRowIds: Record<string, ProjectionRowIdOf> = {};
  const rowIdDeclaredBy = new Map<string, ProjectionRowIdOf | undefined>();
  for (const ext of extensions) {
    assertRowIdOfSources(projectionName, entityName, ext);
    for (const source of ext.sources ?? []) {
      if (rowIdDeclaredBy.has(source) && rowIdDeclaredBy.get(source) !== ext.rowIdOf) {
        throw new Error(
          `Implicit projection "${projectionName}": source "${source}" is declared by several extensions with ` +
            `different or missing rowIdOf — the row id for its events is ambiguous.`,
        );
      }
      rowIdDeclaredBy.set(source, ext.rowIdOf);
      if (ext.rowIdOf !== undefined) extraSourceRowIds[source] = ext.rowIdOf;
    }
  }
  const extraSources = [...rowIdDeclaredBy.keys()].filter((source) => source !== entityName);
  return { extraSources, extraSourceRowIds };
}
