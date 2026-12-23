import { collectPiiSubjectFields } from "@cosmicdrift/kumiko-framework/crypto";
import type {
  AgentRisk,
  EntityDefinition,
  FieldDefinition,
  QueryHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import { hasAccess, normalizeAccessEntry } from "@cosmicdrift/kumiko-framework/engine";
import { isAgentRefusedCrossTenantHandler } from "@cosmicdrift/kumiko-types/agent-exposure";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { addTool, type CatalogSink, objectSchema } from "./catalog-sink.ts";
import { FILTER_OPS } from "./filter-ops.ts";
import type { AgentManifestEntity, RegistrySearchView } from "./types.ts";

/** Field types that declare `filterable` (per `packages/framework/src/engine/types/fields.ts`).
 *  Mapped to the JSON-Schema type an LLM tool-call argument should use. `undefined` = field type
 *  is skipped for exact-lookup tools (not filterable at the type level). */
function jsonSchemaTypeForField(
  field: FieldDefinition,
): Readonly<Record<string, unknown>> | undefined {
  switch (field.type) {
    case "text":
    case "multiSelect":
    case "date":
    case "timestamp":
    case "locatedTimestamp":
      return { type: "string" };
    case "select":
      return { type: "string", enum: field.options };
    case "boolean":
      return { type: "boolean" };
    case "number":
    case "bigInt":
    case "decimal":
      return { type: "number" };
    case "money":
      return {
        type: "integer",
        description: "amount in minor units of the currency (cents for EUR)",
      };
    case "reference":
      return { type: "string", description: `ID referencing "${field.entity}"` };
    default:
      return undefined;
  }
}

function isFilterable(field: FieldDefinition): boolean {
  return "filterable" in field && field.filterable === true;
}

/** True for a `:list`-verb entity query handler, e.g. "my-feature:query:vendor:list" for entity
 *  "vendor" — the only handler shape whose payload accepts `search`/`filter` (see
 *  `packages/framework/src/db/event-store-executor-read.ts`). Handler-first iteration, not
 *  name-reconstruction: `entityName` here always comes from `registry.getHandlerEntity(qn)`,
 *  the registry's own answer for this exact qn, never guessed from kebab-casing rules. */
function isListHandlerQn(qn: string, entityName: string): boolean {
  return qn.endsWith(`:${entityName}:list`);
}

function isDetailHandlerQn(qn: string, entityName: string): boolean {
  return qn.endsWith(`:${entityName}:detail`);
}

/** The entity CRUD tools are enumerated off the registry, not off the manifest, so
 *  `resolveAgentExposure` never runs for them. Only an EXPLICIT opt-out may hide one here —
 *  the resolver's own default is fail-closed on a missing `description`, and CRUD-generated
 *  handlers never carry one, so reusing it would delete every entity tool in every app. */
function isExplicitlyAgentHidden(def: QueryHandlerDef): boolean {
  return (
    def.agent?.expose === false ||
    def.dispatchOnly === true ||
    isAgentRefusedCrossTenantHandler(def)
  );
}

/** The entity a query handler serves to this role as a registry-derived tool, if any. The
 *  manifest and the catalog both decide entity reachability through this one rule. */
export function reachableQueryEntity(
  registry: Pick<RegistrySearchView, "getHandlerEntity">,
  qn: string,
  def: QueryHandlerDef,
  roleFilter: { roles: readonly string[] },
  denyQns: ReadonlySet<string>,
): string | undefined {
  const entityName = registry.getHandlerEntity(qn);
  if (entityName === undefined || denyQns.has(qn) || isExplicitlyAgentHidden(def)) return undefined;
  return hasAccess(roleFilter, def.access) ? entityName : undefined;
}

/** The model's filters feed the WHERE clause, and only the output is field-filtered — a field
 *  whose read access is role- or row-restricted would leak through `totalCount` and hit/miss
 *  probing. Only fields every one of these roles may read without a row condition are offered. */
function isReadableWithoutRowCondition(field: FieldDefinition, roles: readonly string[]): boolean {
  const accessMap = normalizeAccessEntry(field.access?.read);
  if (!accessMap || Object.keys(accessMap).length === 0) return true;
  return roles.every((role) => accessMap[role] === "all");
}

/** Entity CRUD tools are registry-derived, so an explicit `agent.risk` on the handler is read
 *  here; without a hint the read tools stay "low". */
function entityHandlerRisk(registry: RegistrySearchView, qn: string): AgentRisk {
  return registry.getAllQueryHandlers().get(qn)?.agent?.risk ?? "low";
}

function entityDisplayLabel(entity: AgentManifestEntity | undefined, entityName: string): string {
  return entity?.description || entity?.label || entityName;
}

function buildListInputSchema(
  searchableFields: readonly string[],
  filterableFields: readonly string[],
  changedSince: boolean,
): Readonly<Record<string, unknown>> {
  const properties: Record<string, unknown> = {};
  if (changedSince) {
    properties["changedSince"] = {
      type: "string",
      format: "date-time",
      description:
        "Only records created or changed at or after this ISO timestamp (with a UTC offset, e.g. 2026-12-13T10:00:00Z), oldest change first. Read on with `cursor` until nextCursor is null; for the next run start a few minutes before the newest change time and skip the ids you already have.",
    };
  }
  if (searchableFields.length > 0) {
    properties["search"] = {
      type: "string",
      description: `Free-text search over: ${searchableFields.join(", ")}`,
    };
  }
  if (filterableFields.length > 0) {
    properties["filters"] = {
      type: "array",
      description: `Filters combined with AND. Filterable fields: ${filterableFields.join(", ")}`,
      items: {
        type: "object",
        properties: {
          field: { type: "string", enum: filterableFields },
          op: { type: "string", enum: FILTER_OPS },
          value: {},
        },
        required: ["field", "op", "value"],
        additionalProperties: false,
      },
    };
  }
  properties["limit"] = { type: "integer", minimum: 1, maximum: 200 };
  properties["cursor"] = {
    type: "string",
    description: "The nextCursor of the previous page; null there means the end.",
  };
  return objectSchema(properties);
}

function isPersonalField(entity: EntityDefinition | undefined, fieldName: string): boolean {
  return entity !== undefined && collectPiiSubjectFields(entity).includes(fieldName);
}

/** The server searches every searchable field at once, plus the labels of searchable references and
 *  the searchable fields of searchable `hasMany` children. A hit on any personal-data field would
 *  confirm a pii value (or which record belongs to a person), so such an entity gets no search. */
function searchableFieldsOf(
  registry: RegistrySearchView,
  entityName: string,
  sink: CatalogSink,
): readonly string[] {
  const fields = registry.getSearchableFields(entityName);
  if (!sink.excludePii) return fields;
  const entity = registry.getEntity(entityName);
  if (fields.some((name) => isPersonalField(entity, name))) return [];
  const referenceLabelIsPersonal = registry
    .getSearchableReferences(entityName)
    .some((ref) => isPersonalField(registry.getEntity(ref.targetEntityName), ref.labelField));
  if (referenceLabelIsPersonal) return [];
  const childFieldIsPersonal = Object.values(registry.getRelations(entityName)).some(
    (relation) =>
      relation.type === "hasMany" &&
      relation.searchable === true &&
      registry
        .getSearchableFields(relation.target)
        .some((name) => isPersonalField(registry.getEntity(relation.target), name)),
  );
  return childFieldIsPersonal ? [] : fields;
}

export function addRegistrySearchTools(
  registry: RegistrySearchView,
  roleFilter: { roles: readonly string[] },
  denyQns: ReadonlySet<string>,
  sink: CatalogSink,
): void {
  for (const [qn, def] of registry.getAllQueryHandlers()) {
    const entityName = reachableQueryEntity(registry, qn, def, roleFilter, denyQns);
    if (!entityName || !isListHandlerQn(qn, entityName)) continue;

    const entity = registry.getEntity(entityName);
    if (!entity) continue;

    const risk = entityHandlerRisk(registry, qn);
    const searchableFields = searchableFieldsOf(registry, entityName, sink);
    if (searchableFields.length > 0) {
      addTool(
        sink,
        {
          name: `search_${entityName}`,
          description: `Full-text search over ${entityName} across fields: ${searchableFields.join(", ")}. Returns ranked candidates, not a single answer — may need a follow-up find_${entityName}_by_* call to disambiguate.`,
          inputSchema: objectSchema(
            { query: { type: "string", description: "Free-text search query" } },
            ["query"],
          ),
        },
        { kind: "search", entityName, qn, risk },
      );
    }

    const personalFields = sink.excludePii ? collectPiiSubjectFields(entity) : [];
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (!isFilterable(field) || !isReadableWithoutRowCondition(field, roleFilter.roles)) continue;
      if (personalFields.includes(fieldName)) continue;
      const fieldSchema = jsonSchemaTypeForField(field);
      if (!fieldSchema) continue;
      addTool(
        sink,
        {
          name: `find_${entityName}_by_${fieldName}`,
          description: `Exact lookup of ${entityName} where ${fieldName} matches.`,
          inputSchema: objectSchema({ [fieldName]: fieldSchema }, [fieldName]),
        },
        { kind: "findBy", entityName, fieldName, qn, risk },
      );
    }
  }
}

type EntityHandlerQns = {
  readonly detailQnByEntity: ReadonlyMap<string, string>;
  readonly listQnByEntity: ReadonlyMap<string, string>;
  readonly entityListDetailQns: ReadonlySet<string>;
};

export function collectEntityHandlerQns(
  registry: RegistrySearchView,
  roleFilter: { roles: readonly string[] },
  denyQns: ReadonlySet<string>,
): EntityHandlerQns {
  const detailQnByEntity = new Map<string, string>();
  const listQnByEntity = new Map<string, string>();
  // Structural set (role-independent): every qn shaped like an entity list/detail handler, used
  // to keep query-handler tools from ever double-registering a handler already covered by get_/list_.
  const entityListDetailQns = new Set<string>();
  for (const [qn] of registry.getAllQueryHandlers()) {
    const entityName = registry.getHandlerEntity(qn);
    if (!entityName) continue;
    if (isDetailHandlerQn(qn, entityName) || isListHandlerQn(qn, entityName)) {
      entityListDetailQns.add(qn);
    }
  }
  for (const [qn, def] of registry.getAllQueryHandlers()) {
    const entityName = reachableQueryEntity(registry, qn, def, roleFilter, denyQns);
    if (!entityName) continue;
    if (isDetailHandlerQn(qn, entityName)) detailQnByEntity.set(entityName, qn);
    if (isListHandlerQn(qn, entityName)) listQnByEntity.set(entityName, qn);
  }
  return { detailQnByEntity, listQnByEntity, entityListDetailQns };
}

function sortedByEntityName(
  qnByEntity: ReadonlyMap<string, string>,
): readonly (readonly [string, string])[] {
  return [...qnByEntity].sort((a, b) => compareByCodepoint(a[0], b[0]));
}

export function addGetTools(
  registry: RegistrySearchView,
  detailQnByEntity: ReadonlyMap<string, string>,
  entityByName: ReadonlyMap<string, AgentManifestEntity>,
  sink: CatalogSink,
): void {
  for (const [entityName, qn] of sortedByEntityName(detailQnByEntity)) {
    const label = entityDisplayLabel(entityByName.get(entityName), entityName);
    const risk = entityHandlerRisk(registry, qn);
    addTool(
      sink,
      {
        name: `get_${entityName}`,
        description: `Fetch a single ${label} by its id.`,
        inputSchema: objectSchema({ id: { type: "string", description: "Record id (uuid)" } }, [
          "id",
        ]),
      },
      { kind: "server", op: "query", qn, risk, entity: entityName, detail: true },
    );
  }
}

export function addListTools(
  registry: RegistrySearchView,
  listQnByEntity: ReadonlyMap<string, string>,
  entityByName: ReadonlyMap<string, AgentManifestEntity>,
  roles: readonly string[],
  sink: CatalogSink,
): void {
  const changedSince = sink.includeChangedSince;
  for (const [entityName, qn] of sortedByEntityName(listQnByEntity)) {
    const entity = entityByName.get(entityName);
    const label = entityDisplayLabel(entity, entityName);
    const searchableFields = searchableFieldsOf(registry, entityName, sink);
    const definition = registry.getEntity(entityName);
    const filterableFields = (entity?.fields ?? [])
      .filter((field) => field.filterable === true)
      .map((field) => field.name)
      .filter((name) => {
        const field = definition?.fields[name];
        if (field === undefined || !isReadableWithoutRowCondition(field, roles)) return false;
        return !sink.excludePii || !isPersonalField(definition, name);
      });

    const descriptionParts = [`List ${label} records.`];
    if (searchableFields.length > 0) {
      descriptionParts.push(`Free-text search over: ${searchableFields.join(", ")}.`);
    }
    if (filterableFields.length > 0) {
      descriptionParts.push(`Filterable fields: ${filterableFields.join(", ")}.`);
    }
    descriptionParts.push("The result carries a total count.");

    addTool(
      sink,
      {
        name: `list_${entityName}`,
        description: descriptionParts.join(" "),
        inputSchema: buildListInputSchema(searchableFields, filterableFields, changedSince),
      },
      {
        kind: "server",
        op: "query",
        qn,
        risk: entityHandlerRisk(registry, qn),
        entity: entityName,
        list: {
          searchableFields,
          filterableFields,
          ...(changedSince && { changedSince: true as const }),
        },
      },
    );
  }
}
