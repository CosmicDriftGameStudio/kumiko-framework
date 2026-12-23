import type { AggregateKey } from "@cosmicdrift/kumiko-types/aggregate-types";
import type {
  ListRuntimeOptions,
  ParentVisibilityOption,
} from "@cosmicdrift/kumiko-types/event-store-executor-types";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { collectEntityDetailAccess, collectEntityQueryAccess } from "../api/entity-read-access.ts";
import type { SchemaTable } from "../db/dialect.ts";
import type { EagerLoadEntityResolver, EagerLoadViewer } from "../db/eagerload.ts";
import { resolveTableName } from "../db/entity-table-meta.ts";
import { labelListAggregateGroups } from "../db/list-aggregate-labels.ts";
import { isFrameworkSystemUser } from "../db/lock-guard.ts";
import { buildEntityTable } from "../db/table-builder.ts";
import { extractTableInfo } from "../db/table-info.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import { hasAccess } from "./access.ts";
import { IMPLICIT_PROJECTION_SUFFIX } from "./registry-implicit-projections.ts";
import type { HandlerContext, Registry, SessionUser } from "./types/index.ts";

// The rules only change with the registry, so they are collected once, not per request.
function memoizePerRegistry<T extends object>(
  collect: (registry: Registry) => T,
): (registry: Registry) => T {
  const cache = new WeakMap<Registry, T>();
  return (registry) => {
    let value = cache.get(registry);
    if (value === undefined) {
      value = collect(registry);
      cache.set(registry, value);
    }
    return value;
  };
}

const detailAccessOf = memoizePerRegistry(collectEntityDetailAccess);
const queryAccessOf = memoizePerRegistry(collectEntityQueryAccess);

// An entity with a backingTable is read from that table; the implicit projection holds it.
function implicitProjectionOf(ctx: HandlerContext, entityName: string) {
  return ctx.registry
    .getProjectionsForSource(entityName)
    .find((projection) =>
      projection.name.endsWith(`:projection:${entityName}${IMPLICIT_PROJECTION_SUFFIX}`),
    );
}

function readTableOf(ctx: HandlerContext, entityName: string, entity: EntityDefinition) {
  const implicit = implicitProjectionOf(ctx, entityName);
  return implicit?.table ?? buildEntityTable({ ...entity, name: entityName });
}

const readModelOwnersOf = memoizePerRegistry((registry) => {
  const owners = new Map<string, { entity: EntityDefinition; table: SchemaTable }>();
  for (const { source, table } of registry.getAllProjections().values()) {
    if (typeof source !== "string") continue;
    const entity = registry.getReadModelEntity(source);
    if (entity !== undefined) owners.set(source, { entity, table });
  }
  return owners;
});

function readTableResolver(ctx: HandlerContext, label: string) {
  return (name: string) => {
    const entity = ctx.registry.getEntity(name);
    if (entity === undefined) throw new Error(`${label}: unknown entity "${name}"`);
    return readTableOf(ctx, name, entity);
  };
}

export function hostRoleAllowsRead(
  registry: Registry,
  entityName: string,
  user: SessionUser,
): boolean {
  if (isFrameworkSystemUser(user)) return true;
  const rules = queryAccessOf(registry).get(entityName);
  if (rules === undefined || rules.length === 0) return true;
  return rules.some((rule) => hasAccess(user, rule));
}

// The join-row and read gates resolve hosts and file owners against the registry, which only
// exists at request time; the handler check is the one live signals use too.
export function parentVisibilityFor(
  ctx: HandlerContext,
  user: SessionUser,
): ParentVisibilityOption {
  const detailRules = detailAccessOf(ctx.registry);
  return {
    entities: ctx.registry.getAllEntities(),
    readModelEntities: readModelOwnersOf(ctx.registry),
    canReadEntity: (name) => {
      const rule = detailRules.get(name);
      return rule !== undefined && hasAccess(user, rule);
    },
    canReadHostByRole: (name) => hostRoleAllowsRead(ctx.registry, name, user),
    resolveTable: readTableResolver(ctx, "parentVisibility"),
  };
}

function searchableChildRelations(ctx: HandlerContext, entityName: string) {
  const relations: Array<{
    readonly childEntityName: string;
    readonly foreignKey: string;
    readonly searchableFields: readonly string[];
  }> = [];
  for (const relation of Object.values(ctx.registry.getRelations(entityName))) {
    if (relation.type !== "hasMany" || relation.searchable !== true) continue;
    relations.push({
      childEntityName: relation.target,
      foreignKey: relation.foreignKey,
      searchableFields: ctx.registry.getSearchableFields(relation.target),
    });
  }
  return relations;
}

// Registry access only exists at request time, so the searchable/sortable-reference
// caches, the entity resolver and the join-row read gate travel through the
// runtime-override extension point of the executor verbs.
export function entityListRuntime(
  ctx: HandlerContext,
  entityName: string,
  user: SessionUser,
): {
  readonly runtimeOptions: ListRuntimeOptions;
  readonly eagerLoadViewer: EagerLoadViewer;
  readonly resolveEntity: EagerLoadEntityResolver;
} {
  const parentVisibility = parentVisibilityFor(ctx, user);
  const resolveEntity = (name: string) => ctx.registry.getEntity(name);
  const resolveTable = readTableResolver(ctx, "entityListRuntime");
  const readRules = queryAccessOf(ctx.registry);
  return {
    runtimeOptions: {
      ...(ctx.services.searchAdapter !== undefined && {
        searchAdapter: ctx.services.searchAdapter,
      }),
      ...(ctx.includeDeleted === true && { includeDeleted: true }),
      ...(ctx.onlyDeleted === true && { onlyDeleted: true }),
      referenceSearch: {
        fields: ctx.registry.getSearchableReferences(entityName),
        childRelations: searchableChildRelations(ctx, entityName),
        resolveEntity,
        resolveTable,
      },
      referenceSort: {
        fields: ctx.registry.getSortableReferences(entityName),
        resolveEntity,
        resolveTable,
      },
      parentVisibility,
      derivedSql: {
        resolveEntity,
        resolveTable,
        canReadEntity: (name) => (readRules.get(name) ?? []).some((rule) => hasAccess(user, rule)),
        today: ctx.tz.today(ctx.tz.tenant).toString(),
        now: ctx.tz.now().toString(),
      },
    },
    eagerLoadViewer: { user, parentVisibility, resolveTable },
    resolveEntity,
  };
}

// An entity with a backingTable reads and writes that table, whose name the entity's own
// `table` does not say; the implicit projection holds the table the executor really uses.
function physicalReadTableName(
  ctx: HandlerContext,
  entityName: string,
  entity: EntityDefinition,
): string {
  const implicit = implicitProjectionOf(ctx, entityName);
  return implicit !== undefined
    ? extractTableInfo(implicit.table).name
    : resolveTableName(entityName, entity, undefined);
}

// Resolved through the viewer's read access, like list-aggregate labels; non-entity sources yield none.
export async function referenceGroupLabels(
  ctx: HandlerContext,
  user: SessionUser,
  sourceTableName: string,
  groupByField: string,
  keys: readonly AggregateKey[],
  db: TenantDb,
): Promise<ReadonlyMap<string, string>> {
  const labels = new Map<string, string>();
  const owner = [...ctx.registry.getAllEntities()].find(
    ([entityName, entity]) => physicalReadTableName(ctx, entityName, entity) === sourceTableName,
  );
  if (owner === undefined || keys.length === 0) return labels;
  const [entityName, entity] = owner;
  const { eagerLoadViewer, resolveEntity } = entityListRuntime(ctx, entityName, user);
  const labeled = await labelListAggregateGroups(
    { groups: keys.map((key) => ({ key, count: 0, measures: [] })) },
    groupByField,
    { entity, resolveEntity, viewer: eagerLoadViewer },
    db,
  );
  for (const group of labeled.groups) {
    if (group.key !== null && group.label != null && group.label !== "") {
      labels.set(String(group.key), group.label);
    }
  }
  return labels;
}
