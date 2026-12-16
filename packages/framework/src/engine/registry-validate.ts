import type { JobDefinition } from "@cosmicdrift/kumiko-types/config";
import {
  type EntityDefinition,
  type EntityEventMigration,
  isDeclaredEntityVerb,
} from "@cosmicdrift/kumiko-types/fields";
import type { EventPiiFields, EventUpcastFn, NameOrRef } from "@cosmicdrift/kumiko-types/handlers";
import { declaredRateLimitOptions, isRateLimitDisabled } from "@cosmicdrift/kumiko-types/handlers";
import { parseTenantId } from "@cosmicdrift/kumiko-types/identifiers";
import type { ProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import { configureEventPiiCatalog } from "../crypto/event-pii.ts";
import { extractTableName } from "../db/dialect.ts";
import { hasSearchablePlaintext, isSensitiveLabelField } from "../db/entity-field-encryption.ts";
import { entityReadsSystemRows } from "../db/entity-table-meta.ts";
import { type EntityLifecycleVerb, entityEventName } from "../db/event-store-executor-context.ts";
import { tableNameOf } from "../db/table-introspection.ts";
import { resolveMaxPerTenant } from "../jobs/max-per-tenant.ts";
import { hasAccess } from "./access.ts";
import { assertCrossTenantFilesCarryNoReadRule } from "./boot-validator/cross-tenant-file-read.ts";
import { resolveName } from "./handler-helpers.ts";
import { HookPhases } from "./hook-helpers.ts";
import { parseRefTargetEntityName } from "./parse-ref-target.ts";
import type {
  RegistryState,
  SearchableReferenceField,
  SortableReferenceField,
} from "./registry-state.ts";
import {
  buildImplicitProjection,
  hasFieldAccessRules,
  hasReadRestrictedFields,
  mergeExplicitProjectionsIntoImplicit,
  qualify,
} from "./registry-state.ts";
import {
  buildSoftDeleteCleanupJob,
  buildSoftDeleteCleanupSystemJob,
  SOFT_DELETE_CLEANUP_JOB,
  SOFT_DELETE_CLEANUP_SYSTEM_JOB,
  SOFT_DELETE_GRACE_DAYS_KEY,
  softDeleteGraceDaysConfig,
} from "./soft-delete-cleanup.ts";
import { ANONYMOUS_ROLE } from "./system-user.ts";
import type { FeatureDefinition, ReferenceFieldDef } from "./types/index.ts";
import { SYSTEM_TENANT_ID } from "./types/index.ts";

function allHandlerQns(state: RegistryState): ReadonlySet<string> {
  return new Set([...state.writeHandlerMap.keys(), ...state.queryHandlerMap.keys()]);
}

const NAV_ORDER_UNSET = Number.MAX_SAFE_INTEGER;

// Pass 2 for workspaces: fold any nav-self-assigned QNs into their
// workspace's member list. Safe now that every feature (and therefore every
// workspace) is in state.workspaceMap. Workspaces with collectAdminArea then
// append every nav of that area, sorted by order.
export function finalizeWorkspaceNavMembership(state: RegistryState): void {
  // workspace's member list. We can do this safely now that every feature
  // (and therefore every workspace) is in state.workspaceMap. Cross-feature refs
  // — a nav from feature A self-assigning to a workspace from feature B —
  // resolve here because B's workspace was registered in pass 1 above.
  // Dedup: a nav entry that's also in r.workspace({ nav: [...] }) shouldn't
  // appear twice. Boot-validator catches dangling workspace ids.
  for (const [navQn, navDef] of state.navMap) {
    if (!navDef.workspaces || navDef.workspaces.length === 0) continue;
    for (const wsQn of navDef.workspaces) {
      const members = state.navsByWorkspace.get(wsQn);
      if (members === undefined) continue; // dangling — boot-validator reports
      if (!members.includes(navQn)) members.push(navQn);
    }
  }
  for (const [wsQn, wsDef] of state.workspaceMap) {
    const area = wsDef.collectAdminArea;
    if (area === undefined) continue;
    const members = state.navsByWorkspace.get(wsQn);
    if (members === undefined) continue;
    const collected = [...state.navMap]
      .filter(([, navDef]) => navDef.adminArea === area)
      .sort(([, a], [, b]) => (a.order ?? NAV_ORDER_UNSET) - (b.order ?? NAV_ORDER_UNSET));
    for (const [navQn] of collected) {
      if (!members.includes(navQn)) members.push(navQn);
    }
  }
}

// Build handler → entity mapping from feature declarations. Must happen before
// extension processing since extension preSave hooks need entity mappings.
export function populateHandlerEntityMappings(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Build handler → entity mapping from feature declarations (filled by tryMapEntity
  // in defineFeature via the "entityName:verb" colon convention).
  // Must happen before extension processing since extension preSave hooks need entity mappings.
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

export function validateExtensionSelectors(state: RegistryState): void {
  // Selector declarations point into the merged extension + config-key
  // sets — a typo'd extension or dropped key must fail the boot, not
  // silently un-gate readiness.
  for (const [extensionName, qualifiedKey] of state.extensionSelectorMap) {
    if (!state.extensionMap.has(extensionName)) {
      throw new Error(
        `extensionSelector("${extensionName}") declared but no feature ` +
          `registers that extension via extendsRegistrar.`,
      );
    }
    if (!state.configKeyMap.has(qualifiedKey)) {
      throw new Error(
        `extensionSelector("${extensionName}") points at unknown config key ` +
          `"${qualifiedKey}" — no mounted feature declares it.`,
      );
    }
  }
}

// labelField defaults to "id" (a UUID column) elsewhere, but a
// searchable reference ILIKEs the label column — an implicit or explicit
// "id" default would 500 on every search request. Fail at boot.
function buildSearchableReferenceField(
  entityName: string,
  fieldName: string,
  field: ReferenceFieldDef,
  entityMap: ReadonlyMap<string, EntityDefinition>,
): SearchableReferenceField {
  if (field.labelField === undefined || field.labelField === "id") {
    throw new Error(
      `[Entity ${entityName}] field "${fieldName}": searchable reference fields require an ` +
        `explicit, non-"id" labelField. "id" is a UUID column — ILIKE against it fails ` +
        `at request time. Set labelField to a human-readable field on the referenced entity.`,
    );
  }
  if (field.multiple === true) {
    throw new Error(
      `[Entity ${entityName}] field "${fieldName}": searchable is not supported on multiple ` +
        `(array) reference fields — remove "multiple" or "searchable".`,
    );
  }
  const targetEntityName = parseRefTargetEntityName(field.entity);
  const targetEntity = entityMap.get(targetEntityName);
  if (targetEntity !== undefined) {
    if (
      isSensitiveLabelField(targetEntity, field.labelField) &&
      !hasSearchablePlaintext(targetEntity, field.labelField)
    ) {
      throw new Error(
        `[Entity ${entityName}] field "${fieldName}": searchable reference targets ` +
          `"${targetEntityName}.${field.labelField}", which is encrypted/PII and not itself ` +
          `searchable — there is no plaintext anywhere to match a search term against. Mark ` +
          `"${targetEntityName}.${field.labelField}" searchable: true (add find: "fuzzy" if it ` +
          `also carries a personal annotation, so it lands in the derived search index) or ` +
          `remove searchable from "${fieldName}".`,
      );
    }
  }
  return {
    fieldName,
    targetEntityName,
    labelField: field.labelField,
  };
}

// ORDER BY runs against the referenced row's label column, so the
// same explicit-labelField requirement as searchable applies — ordering by the
// "id" default would be a UUID order that looks deliberate to the user.
function buildSortableReferenceField(
  entityName: string,
  fieldName: string,
  field: ReferenceFieldDef,
): SortableReferenceField {
  if (field.labelField === undefined || field.labelField === "id") {
    throw new Error(
      `[Entity ${entityName}] field "${fieldName}": sortable reference fields require an ` +
        `explicit, non-"id" labelField. Ordering by "id" is a UUID order — arbitrary to the ` +
        `user while looking deliberate. Set labelField to a human-readable field on the ` +
        `referenced entity.`,
    );
  }
  if (field.multiple === true) {
    throw new Error(
      `[Entity ${entityName}] field "${fieldName}": sortable is not supported on multiple ` +
        `(array) reference fields — there is no single label to order by; remove "multiple" ` +
        `or "sortable".`,
    );
  }
  return {
    fieldName,
    targetEntityName: parseRefTargetEntityName(field.entity),
    labelField: field.labelField,
  };
}

// longText becomes searchable only through `find: "fuzzy"` (indexed in chunks by the SearchAdapter).
function isSearchableStringField(field: EntityDefinition["fields"][string]): boolean {
  return (field.type === "text" || field.type === "longText") && field.searchable === true;
}

// Precompute: searchable/sortable fields, searchable + sortable reference fields.
export function buildSearchableSortableCaches(state: RegistryState): void {
  for (const [name, entity] of state.entityMap) {
    const searchable: string[] = [];
    const sortable: string[] = [];
    const searchableReferences: SearchableReferenceField[] = [];
    const sortableReferences: SortableReferenceField[] = [];
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (isSearchableStringField(field)) searchable.push(fieldName);
      if (field.type === "text" && field.sortable === true) sortable.push(fieldName);
      if (field.type === "embedded") {
        for (const [subName, subField] of Object.entries(field.schema)) {
          if (subField.searchable === true) searchable.push(`${fieldName}_${subName}`);
        }
      }
      if (field.type === "reference" && field.searchable === true) {
        searchableReferences.push(
          buildSearchableReferenceField(name, fieldName, field, state.entityMap),
        );
      }
      if (field.type === "reference" && field.sortable === true) {
        sortableReferences.push(buildSortableReferenceField(name, fieldName, field));
      }
    }
    state.searchableFieldsCache.set(name, searchable);
    state.sortableFieldsCache.set(name, sortable);
    state.searchableReferencesCache.set(name, searchableReferences);
    state.sortableReferencesCache.set(name, sortableReferences);
  }
}

// Implicit-Projection pro r.entity — see buildImplicitProjection doc above.
export function buildImplicitProjections(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Implicit projection for r.entity. Makes the entity table rebuildable
  // without requiring apps to declare an explicit r.projection.
  // Naming convention: `<feature>:projection:<entityName>-entity` — the
  // "-entity" suffix distinguishes implicit from explicit projections and
  // prevents collisions when someone registers, for example, a
  // cross-aggregate projection using the entity name.
  for (const feature of features) {
    // extendEntityProjection targets must exist as r.entity in the SAME
    // feature — a typo'd entity name would otherwise vanish silently and the
    // extension's events would still be wiped on rebuild.
    for (const extEntity of Object.keys(feature.entityProjectionExtensions ?? {})) {
      if (!feature.entities?.[extEntity]) {
        throw new Error(
          `[Feature ${feature.name}] extendEntityProjection("${extEntity}"): no r.entity ` +
            `with that name in this feature. Declare the entity first — the extension ` +
            `merges into its implicit projection.`,
        );
      }
    }
    for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
      const implicit = buildImplicitProjection(
        feature.name,
        entityName,
        entity,
        qualify,
        feature.entityTables?.[entityName],
        feature.entityProjectionExtensions?.[entityName] ?? [],
        entityReadsSystemRows(feature, entityName, entity),
      );
      const implicitTableName = extractTableName(implicit.table);
      const explicitOnSameTable = [...state.projectionMap.values()].filter(
        (p) => p.isImplicit !== true && tableNameOf(p.table) === implicitTableName,
      );
      const extensionApplyKeys = new Set(
        (feature.entityProjectionExtensions?.[entityName] ?? []).flatMap((ext) =>
          Object.keys(ext.apply),
        ),
      );
      const def = mergeExplicitProjectionsIntoImplicit(
        implicit,
        entityName,
        explicitOnSameTable,
        extensionApplyKeys,
      );
      if (state.projectionMap.has(def.name)) {
        throw new Error(
          `Implicit projection "${def.name}" kollidiert mit einer explizit registrierten r.projection. ` +
            `Implicit-Projections werden für jede r.entity mit "-entity"-Suffix angelegt — ` +
            `benenne deine explicit projection um (z.B. "<entity>-summary") um die Kollision aufzulösen.`,
        );
      }
      state.projectionMap.set(def.name, def);
      const existing = state.projectionsBySource.get(entityName) ?? [];
      existing.push(def);
      state.projectionsBySource.set(entityName, existing);
      // Kept apart from projectionsBySource: callers of that index expect one entity projection per stream.
      for (const extensionSource of def.extraSources ?? []) {
        const extended = state.entityProjectionsByExtensionSource.get(extensionSource) ?? [];
        extended.push(def);
        state.entityProjectionsByExtensionSource.set(extensionSource, extended);
      }
    }
  }
}

export function buildIncomingRelations(state: RegistryState): void {
  for (const [entityName, rels] of state.relationMap) {
    // Build reverse index for incoming relations
    for (const [relName, rel] of Object.entries(rels)) {
      const existing = state.incomingRelationsCache.get(rel.target) ?? [];
      existing.push({ sourceEntity: entityName, relationName: relName, relation: rel });
      state.incomingRelationsCache.set(rel.target, existing);
    }
  }
}

type FeatureQueryHandler = NonNullable<FeatureDefinition["queryHandlers"]>[string];

function assertFieldAccessWriteHandlersEntityMapped(
  state: RegistryState,
  feature: FeatureDefinition,
): void {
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
  handlerName: string,
  handler: FeatureQueryHandler,
  restrictions: { hasFieldAccess: boolean; hasReadRestrictions: boolean },
): void {
  const qualified = qualify(feature.name, "query", handlerName);
  if (handler.resultEntity !== undefined && !state.entityMap.has(handler.resultEntity)) {
    throw new Error(
      `Query handler "${qualified}" resultEntity "${handler.resultEntity}" is not a registered entity.`,
    );
  }
  if (handlerName.includes(":")) {
    // Query handlers with a colon must resolve (typo protection).
    const isEntityMapped = state.handlerEntityMap.has(qualified);
    if (restrictions.hasFieldAccess && !isEntityMapped) {
      throw new Error(
        `Query handler "${qualified}" looks entity-bound but no matching entity exists. ` +
          `Either fix the entity name, or use a name without colons for standalone queries.`,
      );
    }
    if (isEntityMapped) return;
  }
  if (
    restrictions.hasReadRestrictions &&
    handler.resultEntity === undefined &&
    handler.unfilteredResult === undefined
  ) {
    throw new Error(
      `Query handler "${qualified}" returns data of feature "${feature.name}", whose entities have read-restricted or writeOnly fields, but declares no resultEntity. ` +
        `Set resultEntity to the entity whose rows it returns, or unfilteredResult: { reason } when it returns no entity rows.`,
    );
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

export function validateFieldAccessHandlersAreEntityMapped(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Validate: handlers in features with field-access rules must be entity-mapped.
  // Without entity mapping, field-level access checks are silently skipped (security gap).
  for (const feature of features) {
    const withExtensionFields = featureWithExtensionFields(state, feature);
    const restrictions = {
      hasFieldAccess: hasFieldAccessRules(withExtensionFields),
      hasReadRestrictions: hasReadRestrictedFields(withExtensionFields),
    };

    if (restrictions.hasFieldAccess) {
      assertFieldAccessWriteHandlersEntityMapped(state, feature);
    }

    for (const [handlerName, handler] of Object.entries(feature.queryHandlers ?? {})) {
      assertQueryHandlerEntityBinding(state, feature, handlerName, handler, restrictions);
    }
  }
}

export function validateRelationTargetsExist(state: RegistryState): void {
  // Validate: all relation targets must reference existing entities
  for (const [entityName, rels] of state.relationMap) {
    for (const [relName, rel] of Object.entries(rels)) {
      if (!state.entityMap.has(rel.target)) {
        throw new Error(
          `Relation "${entityName}.${relName}" targets entity "${rel.target}" which does not exist`,
        );
      }
    }
  }
}

export function validateEventMigrationVersions(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Build + validate event upcaster chains. Run AFTER all features are
  // ingested so defineEvent's `migrations` option can reference events from
  // any feature (same feature in practice, but the check stays lax for
  // future cross-feature event packs).
  for (const feature of features) {
    for (const [shortName, migrations] of Object.entries(feature.eventMigrations ?? {})) {
      const qualified = qualify(feature.name, "event", shortName);
      // registerEventMigration only ever runs alongside state.events[name]=def
      // in the same defineEvent call (feature-config-events-jobs.ts:260-269),
      // so a migrations entry here guarantees a matching eventMap entry.
      // biome-ignore lint/style/noNonNullAssertion: invariant proven above
      const eventDef = state.eventMap.get(qualified)!;
      for (const m of migrations) {
        if (m.toVersion > eventDef.version) {
          throw new Error(
            `Feature "${feature.name}" declares a migration for event "${shortName}" from v${m.fromVersion} to v${m.toVersion} ` +
              `but r.defineEvent declares only version ${eventDef.version}. ` +
              `Bump the version in defineEvent to at least ${m.toVersion}, or remove the migration.`,
          );
        }
      }
    }
  }
}

export const ENTITY_LIFECYCLE_VERBS = [
  "created",
  "updated",
  "deleted",
  "restored",
  "forgotten",
] as const satisfies readonly EntityLifecycleVerb[];

const MAX_ENTITY_EVENT_VERSION = 999;

type RowTransform = EntityEventMigration["transform"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// created is the flat row, updated carries changes + previous, the rest only previous.
function rowPartKeys(verb: EntityLifecycleVerb): readonly string[] | "whole" {
  if (verb === "created") return "whole";
  if (verb === "updated") return ["changes", "previous"];
  return ["previous"];
}

export function adaptRowTransformToPayload(
  verb: EntityLifecycleVerb,
  transform: RowTransform,
): EventUpcastFn {
  const parts = rowPartKeys(verb);
  return async (payload, ctx) => {
    if (!isRecord(payload)) return payload;
    if (parts === "whole") return transform(payload, ctx);
    const result: Record<string, unknown> = { ...payload };
    for (const key of parts) {
      const part = payload[key];
      if (isRecord(part)) result[key] = await transform(part, ctx);
    }
    return result;
  };
}

// Boot-time check of an entity's eventVersion/eventMigrations; returns the steps keyed by fromVersion, empty for v1.
function entityEventMigrationSteps(
  entityName: string,
  eventVersion: number,
  migrations: readonly EntityEventMigration[],
): Map<number, RowTransform> {
  if (
    !Number.isInteger(eventVersion) ||
    eventVersion < 1 ||
    eventVersion > MAX_ENTITY_EVENT_VERSION
  ) {
    throw new Error(
      `Entity "${entityName}" declares eventVersion ${String(eventVersion)}; it must be an integer between 1 and ${MAX_ENTITY_EVENT_VERSION}.`,
    );
  }
  if (eventVersion === 1 && migrations.length > 0) {
    throw new Error(
      `Entity "${entityName}" declares eventMigrations but no eventVersion > 1. Set eventVersion to the target version.`,
    );
  }
  const steps = new Map<number, RowTransform>();
  for (const m of migrations) {
    if (m.toVersion !== m.fromVersion + 1 || m.toVersion > eventVersion) {
      throw new Error(
        `Entity "${entityName}" declares an eventMigration v${m.fromVersion} → v${m.toVersion}; ` +
          `steps must advance by exactly one and not exceed eventVersion ${eventVersion}.`,
      );
    }
    steps.set(m.fromVersion, m.transform);
  }
  for (let v = 1; v < eventVersion; v++) {
    if (!steps.has(v)) {
      throw new Error(
        `Entity "${entityName}" declares eventVersion ${eventVersion} but no eventMigration ` +
          `covers the step v${v} → v${v + 1}.`,
      );
    }
  }
  return steps;
}

export function buildEntityEventUpcasterChains(state: RegistryState): void {
  for (const [entityName, entity] of state.entityMap) {
    const eventVersion = entity.eventVersion ?? 1;
    const steps = entityEventMigrationSteps(entityName, eventVersion, entity.eventMigrations ?? []);
    if (eventVersion === 1) continue;
    // A declared verb carries the updated payload shape, so its upcaster adapts like updated.
    const shapes: readonly (readonly [string, EntityLifecycleVerb])[] = [
      ...ENTITY_LIFECYCLE_VERBS.map((verb) => [entityEventName(entityName, verb), verb] as const),
      ...Object.keys(entity.verbs ?? {}).map(
        (verb) => [`${entityName}.${verb}`, "updated"] as const,
      ),
    ];
    for (const [key, shapeVerb] of shapes) {
      if (state.eventUpcasterMap.has(key) || state.eventMap.has(key)) {
        throw new Error(
          `Entity event type "${key}" collides with an already registered event; event types must be unique.`,
        );
      }
      const chain = new Map<number, EventUpcastFn>();
      for (const [from, transform] of steps) {
        chain.set(from, adaptRowTransformToPayload(shapeVerb, transform));
      }
      state.eventUpcasterMap.set(key, { currentVersion: eventVersion, chain });
    }
  }
}

export function buildEventUpcasterChains(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Stitch the upcaster chain per qualified event. At this point, gaps in
  // the chain (e.g. defineEvent version=3 but only a 1→2 migration exists)
  // are hard errors — they would silently hand a v2-shape payload to a
  // consumer expecting v3 at runtime, which is the class of bug upcasters
  // are supposed to prevent.
  for (const [qualified, eventDef] of state.eventMap) {
    const chainMap = new Map<number, EventUpcastFn>();
    // Locate the feature that owns this event (to pick up its migrations).
    for (const feature of features) {
      for (const [shortName, migs] of Object.entries(feature.eventMigrations ?? {})) {
        const candidateQn = qualify(feature.name, "event", shortName);
        if (candidateQn !== qualified) continue;
        for (const m of migs) chainMap.set(m.fromVersion, m.transform);
      }
    }
    if (eventDef.version > 1) {
      for (let v = 1; v < eventDef.version; v++) {
        if (!chainMap.has(v)) {
          throw new Error(
            `Event "${qualified}" declares version ${eventDef.version} but no migration ` +
              `covers the step v${v} → v${v + 1}. Add { fromVersion: ${v}, toVersion: ${v + 1}, transform } to r.defineEvent("${qualified.split(":").pop() ?? qualified}", ...)'s migrations array ` +
              `so stored v${v} payloads can be upcast on read.`,
          );
        }
      }
    }
    state.eventUpcasterMap.set(qualified, {
      currentVersion: eventDef.version,
      chain: chainMap,
    });
  }
}

function collectValidProjectionEventTypes(
  state: RegistryState,
  projDef: ProjectionDefinition,
  rebuildSources: readonly string[],
): Set<string> {
  const validEventTypes = new Set<string>();
  // An extension source may be a stream whose events the executor writes under a
  // name that is no registered entity (document-extract); its auto-verbs count.
  const extensionSources = projDef.extraSources ?? [];
  for (const src of rebuildSources) {
    if (state.entityMap.has(src) || extensionSources.includes(src)) {
      for (const verb of ENTITY_LIFECYCLE_VERBS) validEventTypes.add(`${src}.${verb}`);
      for (const verb of Object.keys(state.entityMap.get(src)?.verbs ?? {}))
        validEventTypes.add(`${src}.${verb}`);
    }
  }
  // Domain events are valid apply-keys for any projection. They arrive via
  // ctx.events.append on a specific aggregate — the runtime matches by event
  // type, so a projection can observe domain events whose aggregate matches
  // one of its declared sources.
  for (const domainEvt of state.eventMap.keys()) validEventTypes.add(domainEvt);
  return validEventTypes;
}

// In events-only mode, at least one apply-key MUST be a domain-event —
// otherwise the source is simply a typo (no events will ever fire).
function assertEventsOnlySourceHasDomainEventApplyKey(
  state: RegistryState,
  projName: string,
  projDef: ProjectionDefinition,
  sources: readonly string[],
): void {
  const hasAnyDomainEvent = Object.keys(projDef.apply).some((k) => state.eventMap.has(k));
  if (hasAnyDomainEvent) return;
  const unregistered = sources.filter((src) => !state.entityMap.has(src));
  throw new Error(
    `Projection "${projName}" declares source(s) [${unregistered.join(", ")}] that are not registered entities, ` +
      `and has no domain-event apply-keys. This is either a typo or a missing r.defineEvent registration. ` +
      `Events-only projections need at least one apply-key from r.defineEvent; ` +
      `CRUD-style projections need r.entity({ name: "${unregistered[0]}", ... }).`,
  );
}

function assertApplyKeysAreValidEventTypes(
  projName: string,
  projDef: ProjectionDefinition,
  sources: readonly string[],
  validEventTypes: ReadonlySet<string>,
): void {
  for (const applyKey of Object.keys(projDef.apply)) {
    if (!validEventTypes.has(applyKey)) {
      throw new Error(
        `Projection "${projName}" has an apply handler for "${applyKey}" but no such event ` +
          `type exists for its source(s) [${sources.join(", ")}]. ` +
          `Valid types: ${[...validEventTypes].join(", ")}. ` +
          `Check for a typo — auto-verbs follow "<entity>.<verb>"; ` +
          `domain events follow "<feature>:event:<short-name>" (see r.defineEvent).`,
      );
    }
  }
}

export function validateProjectionApplyKeys(state: RegistryState): void {
  // Validate: every projection's source must reference a registered entity.
  // A typo ("unti" instead of "unit") would otherwise be a silent no-op —
  // the projection is stored but never fires because no aggregateType ever
  // matches. Fail at boot so the feature author sees it immediately.
  //
  // Same guard extends to apply-keys: a handler for "unit.creatd" (missing
  // 'e') would silently never fire. Valid apply-keys are the auto-generated
  // CRUD types per source entity PLUS every domain event registered via
  // r.defineEvent — an apply-handler for a domain event is how a projection
  // reacts to ctx.events.append writes on the same aggregate stream.
  for (const [projName, projDef] of state.projectionMap) {
    const sources = Array.isArray(projDef.source) ? projDef.source : [projDef.source];
    // extraSources (r.extendEntityProjection) sit in the rebuild filter, so
    // their auto-verbs are legitimately observable apply-keys too.
    const rebuildSources = [...sources, ...(projDef.extraSources ?? [])];
    // Two source-modes are legal:
    //
    //  (a) Registered entity (r.entity({ name: src, ... })) — the "normal" case:
    //      auto-lifecycle events `<src>.created/.updated/.deleted/.restored`
    //      fire when the event-store-executor writes, and any domain-event
    //      (r.defineEvent) appended onto an aggregate of that type is
    //      observable too.
    //
    //  (b) Events-only source — no r.entity registered, but at least one
    //      apply-key must be a domain-event (not a CRUD-verb on the source
    //      name). Use-case: features that own an append-only event-stream
    //      without a CRUD lifecycle, e.g. `deliveryAttempt` (each call to
    //      the delivery-service produces one event on a fresh aggregate)
    //      or `jobRun` (BullMQ-callback-driven lifecycle, no executor).
    //      A "Shape-Anchor"-entity is no longer needed for this case.
    const isEventsOnlySource = !sources.every((src) => state.entityMap.has(src));
    const validEventTypes = collectValidProjectionEventTypes(state, projDef, rebuildSources);

    if (isEventsOnlySource) {
      assertEventsOnlySourceHasDomainEventApplyKey(state, projName, projDef, sources);
    }

    assertApplyKeysAreValidEventTypes(projName, projDef, sources, validEventTypes);
  }
}

export function validateRequiredFeatures(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Validate: all required features must be registered
  for (const feature of features) {
    for (const required of feature.requires ?? []) {
      if (!state.featureMap.has(required)) {
        throw new Error(
          `Feature "${feature.name}" requires feature "${required}" which is not registered`,
        );
      }
    }
  }
}

// The record mapping feeds template variables from an entity row, so every part
// of it is checked against the finished registry: entity, variables, field roots.
export function validateNotificationRecordMappings(state: RegistryState): void {
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    const { record, variables } = notifDef;
    if (record === undefined) continue;
    const where = `Notification "${qualifiedName}" record mapping`;
    const entity = state.entityMap.get(record.entity);
    if (entity === undefined) {
      throw new Error(`${where}: entity "${record.entity}" is not registered`);
    }
    if (variables === undefined) {
      throw new Error(`${where} needs declared variables to map onto`);
    }
    for (const [variable, path] of Object.entries(record.map)) {
      if (!Object.hasOwn(variables, variable)) {
        throw new Error(`${where}: "${variable}" is not a declared variable`);
      }
      const root = path.split(".")[0] ?? "";
      if (root !== "id" && !Object.hasOwn(entity.fields, root)) {
        throw new Error(
          `${where}: path "${path}" for variable "${variable}" does not start with a field of entity "${record.entity}"`,
        );
      }
    }
  }
}

export function validateNotificationRenamedFrom(state: RegistryState): void {
  const ownerByAlias = new Map<string, string>();
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    for (const alias of notifDef.renamedFrom ?? []) {
      const where = `Notification "${qualifiedName}" renamedFrom "${alias}"`;
      if (alias === "*") {
        throw new Error(`${where}: "*" is the preference wildcard, not a notification name`);
      }
      if (state.notificationMap.has(alias)) {
        throw new Error(
          `${where} is a current notification name; remove it from renamedFrom or rename the notification`,
        );
      }
      const otherOwner = ownerByAlias.get(alias);
      if (otherOwner !== undefined && otherOwner !== qualifiedName) {
        throw new Error(
          `${where} is also declared by notification "${otherOwner}"; an alias can have only one owner, remove it from one of them`,
        );
      }
      ownerByAlias.set(alias, qualifiedName);
    }
  }
}

export function resolveNotificationTriggersAndRegisterHooks(state: RegistryState): void {
  // Resolve notification triggers and register postSave hooks
  // Done after all features are registered so cross-feature triggers work
  const allHandlerNames = allHandlerQns(state);
  for (const [qualifiedName, notifDef] of state.notificationMap) {
    const { trigger, recipient, data: buildData } = notifDef;
    // Trigger-less notifications are only sent explicitly via ctx.notify.
    if (trigger === undefined || recipient === undefined || buildData === undefined) continue;
    // Both maps are populated in lockstep — same key-set by construction.
    const featureName = state.notificationFeatureMap.get(qualifiedName) as string; // @cast-boundary engine-bridge
    // I'll try the easy path first: if the trigger is already a fully qualified QN
    // (cross-feature), I take it as-is. Otherwise I qualify with the own feature —
    // as a write handler first (the common case), then as a query. If nothing
    // matches by then, it was a typo and I'll say so.
    let triggerOn: string;
    if (allHandlerNames.has(trigger.on)) {
      triggerOn = trigger.on;
    } else {
      // Try as write handler first (most common), then query
      const writeQn = qualify(featureName, "write", trigger.on);
      const queryQn = qualify(featureName, "query", trigger.on);
      if (allHandlerNames.has(writeQn)) {
        triggerOn = writeQn;
      } else if (allHandlerNames.has(queryQn)) {
        triggerOn = queryQn;
      } else {
        throw new Error(
          `Notification "${qualifiedName}" triggers on "${trigger.on}" ` +
            `but no handler with that name exists. ` +
            `Tried: "${trigger.on}", "${writeQn}", and "${queryQn}"`,
        );
      }
    }
    // Update the stored definition with resolved trigger
    state.notificationMap.set(qualifiedName, { ...notifDef, trigger: { on: triggerOn } });

    if (!state.postSaveHooks.has(triggerOn)) state.postSaveHooks.set(triggerOn, []);
    state.postSaveHooks.get(triggerOn)?.push({
      phase: HookPhases.afterCommit,
      featureName,
      fn: async (result, context) => {
        if (!context.notify) {
          context.obs.log?.debug(
            `notification ${qualifiedName}: skipping — no notify function configured on context`,
          );
          return;
        }
        const to = recipient(result);
        if (to === null) {
          context.obs.log?.debug(
            `notification ${qualifiedName}: skipping — recipient resolver returned null for result ${result.id}`,
          );
          return;
        }
        const data = buildData(result);
        await context.notify(qualifiedName, { to, data });
      },
    });
  }
}

export function validateLifecycleHookTargets(state: RegistryState): void {
  // Validate: lifecycle hook targets must reference existing handlers
  const allHandlers = allHandlerQns(state);
  const lifecycleHookMaps = [
    { map: state.preSaveHooks, phase: "preSave" },
    { map: state.postSaveHooks, phase: "postSave" },
    { map: state.preDeleteHooks, phase: "preDelete" },
    { map: state.postDeleteHooks, phase: "postDelete" },
    { map: state.postQueryHooks, phase: "postQuery" },
  ] as const;

  // I'd rather warn you now at boot than have you open a ticket three weeks from now
  // saying "my hook isn't firing". One typo in the target and the thing goes silent.
  for (const { map, phase } of lifecycleHookMaps) {
    for (const hookTarget of map.keys()) {
      if (!allHandlers.has(hookTarget)) {
        throw new Error(
          `${phase} hook targets "${hookTarget}" but no handler with that name exists. ` +
            `Check for typos — the hook will never fire.`,
        );
      }
    }
  }
}

export function validateEntityHookTargets(
  state: RegistryState,
  features: readonly FeatureDefinition[],
): void {
  // Same logic for entity-keyed hooks — targets must reference existing entities.
  // A hook whose target has a typo silently registers
  // and never fires. Validates all four entity-hook types (postSave/preDelete/
  // postDelete/postQuery) — net cleanup of an existing antipattern, not a
  // postQuery-special.
  const allEntities = new Set<string>();
  for (const feature of features) {
    for (const entityName of Object.keys(feature.entities ?? {})) {
      allEntities.add(entityName);
    }
  }
  const entityHookMaps = [
    { map: state.entityPostSaveHooks, phase: "postSave (entityHook)", kind: "hook" },
    { map: state.entityPreDeleteHooks, phase: "preDelete (entityHook)", kind: "hook" },
    { map: state.entityPostDeleteHooks, phase: "postDelete (entityHook)", kind: "hook" },
    { map: state.entityPostQueryHooks, phase: "postQuery (entityHook)", kind: "hook" },
    { map: state.searchPayloadExtensions, phase: "searchPayloadExtension", kind: "extension" },
  ] as const;
  for (const { map, phase, kind } of entityHookMaps) {
    for (const entityName of map.keys()) {
      if (!allEntities.has(entityName)) {
        throw new Error(
          `${phase} ${kind} targets entity "${entityName}" but no entity with that name exists. ` +
            `Check for typos — the ${kind} will never fire.`,
        );
      }
    }
  }
}

export function resolveJobTriggers(state: RegistryState): void {
  // Job event triggers must reference an r.defineEvent registration or an
  // entity lifecycle event; handler names are rejected. Both are delivered by
  // the job-trigger event consumer (pipeline/job-trigger-consumer.ts). Short
  // event names are qualified against the job's own feature and written back,
  // because the job runner matches by exact QN.
  const allHandlers = allHandlerQns(state);
  for (const [jobName, jobDef] of state.jobMap) {
    if (!("on" in jobDef.trigger)) continue;
    const featureName = state.jobFeatureMap.get(jobName);
    const triggerOn = jobDef.trigger.on;
    const resolveTrigger = (trigger: NameOrRef): string =>
      resolveJobTriggerName(state, allHandlers, jobName, featureName, resolveName(trigger));
    const resolvedOn = isNameOrRefList(triggerOn)
      ? triggerOn.map(resolveTrigger)
      : resolveTrigger(triggerOn);
    if (jobDef.trigger.catchUp) {
      const targets = isNameOrRefList(resolvedOn) ? resolvedOn : [resolvedOn];
      const notEvents = targets.filter((qn) => !state.eventMap.has(qn));
      if (notEvents.length > 0) {
        throw new Error(
          `Job "${jobName}" sets trigger.catchUp but ${notEvents.map((qn) => `"${qn}"`).join(", ")} ` +
            `is not an r.defineEvent event. catchUp replays stored events, so every "on" entry must be an event.`,
        );
      }
    }
    state.jobMap.set(jobName, { ...jobDef, trigger: { ...jobDef.trigger, on: resolvedOn } });
  }
}

// Array.isArray does not narrow a readonly array out of a union.
function isNameOrRefList(on: NameOrRef | readonly NameOrRef[]): on is readonly NameOrRef[] {
  return Array.isArray(on);
}

// An already-qualified name (e.g. a misspelled own-feature QN) is not a
// short name; qualify() rejects it, and the "no handler" error below names it.
function qualifyShortTriggerName(
  featureName: string,
  type: "write" | "query" | "event",
  trigger: string,
): string[] {
  try {
    return [qualify(featureName, type, trigger)];
  } catch {
    return [];
  }
}

function resolveJobTriggerName(
  state: RegistryState,
  allHandlers: ReadonlySet<string>,
  jobName: string,
  featureName: string | undefined,
  trigger: string,
): string {
  if (state.eventMap.has(trigger) || isEntityLifecycleEventType(state, trigger)) return trigger;
  const qualifyAs = (types: readonly ("write" | "query" | "event")[]): string[] =>
    featureName === undefined
      ? []
      : types.flatMap((type) => qualifyShortTriggerName(featureName, type, trigger));
  const eventCandidates = qualifyAs(["event"]);
  const eventMatch = eventCandidates.find((qn) => state.eventMap.has(qn));
  if (eventMatch !== undefined) return eventMatch;
  const handlerMatch = [trigger, ...qualifyAs(["write", "query"])].find((qn) =>
    allHandlers.has(qn),
  );
  if (handlerMatch !== undefined) {
    throw new Error(
      `Job "${jobName}" triggers on handler "${handlerMatch}". Jobs trigger on events only: a handler trigger ` +
        `fired after the commit and was lost when the process died before the enqueue. Append an r.defineEvent ` +
        `event in the handler (ctx.events.append) and trigger on it, or trigger on the entity event ` +
        `"<entity>.created|updated|deleted|restored|forgotten".`,
    );
  }
  throw new Error(
    `Job "${jobName}" triggers on "${trigger}" but no event with that name exists. ` +
      `Tried: ${[trigger, ...eventCandidates].map((name) => `"${name}"`).join(", ")}`,
  );
}

function isEntityLifecycleEventType(state: RegistryState, name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  const verb = name.slice(dot + 1);
  const entity = state.entityMap.get(name.slice(0, dot));
  return (
    entity !== undefined &&
    (isOneOf(ENTITY_LIFECYCLE_VERBS, verb) || isDeclaredEntityVerb(entity, verb))
  );
}

export function validateLiveEntities(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    for (const entityName of handler.liveEntities ?? []) {
      if (state.entityMap.has(entityName)) continue;
      throw new Error(
        `Query handler "${handlerQn}" declares liveEntities "${entityName}" but no entity with that name is registered`,
      );
    }
  }
}

export function validateLiveSources(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    for (const sourceName of handler.liveSources ?? []) {
      if (state.multiStreamProjectionMap.has(sourceName) || state.storeTableMap.has(sourceName)) {
        continue;
      }
      throw new Error(
        `Query handler "${handlerQn}" declares liveSources "${sourceName}" but no multi-stream projection or store table with that name is registered`,
      );
    }
  }
}

// The shared answer is computed outside any HTTP request, so a per-user, per-tenant or per-handler bucket
// would be charged by the server (and shared by every visitor) instead of being skipped for want of an IP.
const IP_ONLY_RATE_LIMIT_PERS: readonly string[] = ["ip", "ip+handler"];

export function validateSharedAnswers(state: RegistryState): void {
  for (const [handlerQn, handler] of state.queryHandlerMap) {
    if (handler.sharedAnswer !== true) continue;
    const reject = (reason: string): never => {
      throw new Error(`Query handler "${handlerQn}" sets sharedAnswer but ${reason}`);
    };
    if (handler.dispatchOnly === true) reject("is dispatchOnly, so no visitor can ask for it");
    if (!hasAccess({ roles: [ANONYMOUS_ROLE] }, handler.access)) {
      reject('is not callable anonymously (access must include the "anonymous" role)');
    }
    if (!handler.schema.safeParse({}).success) {
      reject("its schema does not accept the empty payload {} the shared answer is computed with");
    }
    if ((handler.liveEntities ?? []).length + (handler.liveSources ?? []).length === 0) {
      reject(
        "declares neither liveEntities nor liveSources, so nothing would trigger a new answer",
      );
    }
    if (
      declaredRateLimitOptions(handler.rateLimit).some(
        (option) => !IP_ONLY_RATE_LIMIT_PERS.includes(option.per),
      )
    ) {
      reject('has a rateLimit that is not per "ip" or "ip+handler"');
    }
  }
}

function assertOnlyTenantsOption(jobName: string, jobDef: JobDefinition): void {
  const { onlyTenants } = jobDef;
  if (onlyTenants === undefined) return;
  if (!jobDef.perTenant) {
    throw new Error(`Job "${jobName}" sets onlyTenants without perTenant`);
  }
  if ("on" in jobDef.trigger) {
    throw new Error(
      `Job "${jobName}" sets onlyTenants on an event trigger; event-triggered runs take the event's tenant`,
    );
  }
  if (onlyTenants.length === 0) {
    throw new Error(`Job "${jobName}" sets an empty onlyTenants list`);
  }
  if (jobDef.includeSystemTenant) {
    throw new Error(`Job "${jobName}" cannot combine onlyTenants with includeSystemTenant`);
  }
  for (const id of onlyTenants) {
    if (parseTenantId(id) === null) {
      throw new Error(`Job "${jobName}" lists "${id}" in onlyTenants, which is not a tenant id`);
    }
    if (id === SYSTEM_TENANT_ID) {
      throw new Error(
        `Job "${jobName}" lists the system tenant in onlyTenants; a job without perTenant already runs for it`,
      );
    }
  }
}

export function validatePerTenantJobOptions(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    if (jobDef.includeSystemTenant && !jobDef.perTenant) {
      throw new Error(`Job "${jobName}" sets includeSystemTenant without perTenant`);
    }
    assertOnlyTenantsOption(jobName, jobDef);
  }
}

export function validateBootGates(state: RegistryState): void {
  // Boot gates run inline in JobRunner.start(), which has neither the
  // per-tenant fan-out (that re-enqueues) nor the sequential lock's
  // re-enqueue-and-return path. Both would make the gate pass silently
  // without ever running the handler.
  for (const [jobName, jobDef] of state.jobMap) {
    if (!jobDef.bootGate) continue;
    if (jobDef.perTenant) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with perTenant`);
    }
    if (jobDef.concurrency === "sequential") {
      throw new Error(`Job "${jobName}" cannot combine bootGate with concurrency "sequential"`);
    }
    // The gate already runs inline each start; runOnBoot would enqueue the same
    // handler again under the same boot job id (runs twice, shared bull_job_id).
    if (jobDef.runOnBoot) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with runOnBoot`);
    }
  }
}

export function validateJobBackoff(state: RegistryState): void {
  // Object-form backoff carries an explicit delayMs base — catch a bad value
  // at boot instead of letting BullMQ silently compute NaN/undefined delays.
  for (const [jobName, jobDef] of state.jobMap) {
    if (typeof jobDef.backoff !== "object") continue;
    const { delayMs } = jobDef.backoff;
    if (delayMs === undefined) continue;
    if (!Number.isInteger(delayMs) || delayMs <= 0) {
      throw new Error(
        `Job "${jobName}" backoff.delayMs must be a positive integer (got ${delayMs})`,
      );
    }
  }
}

export function validateMaxDefers(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    const { maxDefers } = jobDef;
    if (maxDefers !== undefined && (!Number.isInteger(maxDefers) || maxDefers <= 0)) {
      throw new Error(`Job "${jobName}" maxDefers must be a positive integer (got ${maxDefers})`);
    }
  }
}

export function validateMaxPerTenant(state: RegistryState): void {
  for (const [jobName, jobDef] of state.jobMap) {
    const resolved = resolveMaxPerTenant(jobDef);
    if (!resolved) continue;
    if (!Number.isInteger(resolved.limit) || resolved.limit <= 0) {
      throw new Error(
        `Job "${jobName}" maxPerTenant limit must be a positive integer (got ${resolved.limit})`,
      );
    }
    if (resolved.onLimit === "skip" && "on" in jobDef.trigger && jobDef.trigger.catchUp) {
      throw new Error(
        `Job "${jobName}" cannot combine trigger.catchUp with maxPerTenant onLimit "skip" (a plain number is skip): a replay must not discard history. Use onLimit "defer".`,
      );
    }
    if (typeof jobDef.maxPerTenant !== "object") continue;
    const { deferMs } = jobDef.maxPerTenant;
    if (deferMs !== undefined && (!Number.isInteger(deferMs) || deferMs <= 0)) {
      throw new Error(
        `Job "${jobName}" maxPerTenant.deferMs must be a positive integer (got ${deferMs})`,
      );
    }
    // The inline boot-gate path has no BullMQ token to move the job to delayed with.
    if (resolved.onLimit === "defer" && jobDef.bootGate) {
      throw new Error(`Job "${jobName}" cannot combine bootGate with maxPerTenant onLimit "defer"`);
    }
  }
}

export function validateExtensionUsageTargets(state: RegistryState): void {
  // Validate: extension usages must reference existing extensions
  for (const usage of state.extensionUsages) {
    if (!state.extensionMap.has(usage.extensionName)) {
      throw new Error(
        `Extension usage "${usage.extensionName}" on entity "${usage.entityName}" references an extension that does not exist`,
      );
    }
  }
}

// Pre-compute: any handler with a rateLimit option?
export function computeHasRateLimitedHandler(state: RegistryState): void {
  // Pre-compute: any handler with a rateLimit option? Keeps the boot
  // path able to short-circuit the RateLimitResolver wiring (and its
  // Lua-script registration on Redis) when nobody opted in. Deliberately
  // stays limited to explicit, non-disabled `rateLimit` declarations —
  // `{ disabled: true }` must not auto-wire a resolver for an app that only
  // opted OUT, and the systemScope default only fires once a resolver
  // already exists, so it must not force wantsL3 either.
  state.hasRateLimitedHandlerCached = (() => {
    for (const h of state.writeHandlerMap.values()) {
      if (h.rateLimit !== undefined && !isRateLimitDisabled(h.rateLimit)) return true;
      if (h.additionalRateLimits !== undefined) return true;
    }
    for (const h of state.queryHandlerMap.values()) {
      if (h.rateLimit !== undefined && !isRateLimitDisabled(h.rateLimit)) return true;
      if (h.additionalRateLimits !== undefined) return true;
    }
    return false;
  })();
}

export function publishEventPiiCatalog(state: RegistryState): void {
  // Publish the event-PII catalog: append() — the single write funnel
  // into kumiko_events — encrypts catalogued payload fields regardless of
  // which path produced the event (ctx.events.append, MSP-apply, low-level
  // append in delivery/jobs loggers).
  //
  // Defense-in-depth: defineEvent is the only producer of
  // EventDef.piiFields and already fails closed without a stance, but this
  // boot gate re-checks every registered event — a future producer that
  // forgets to run through defineEvent would otherwise leave a hole where
  // append() silently ships plaintext instead of refusing to boot.
  const eventPiiCatalog = new Map<string, EventPiiFields>();
  for (const [qualified, def] of state.eventMap) {
    if (def.piiFields === undefined) {
      throw new Error(
        `Registered event "${qualified}" has no PII stance. Every r.defineEvent(...) call must pass { piiFields: { ... } } or { piiFields: "none" }.`,
      );
    }
    if (def.piiFields === "none") continue;
    eventPiiCatalog.set(qualified, def.piiFields);
  }
  configureEventPiiCatalog(eventPiiCatalog);
}

export function autoWireSoftDeleteJobs(state: RegistryState): void {
  // Auto-wire the soft-delete cleanup cron + its grace-days config key when ANY
  // entity opts into softDelete — the framework owns this machinery, no feature
  // declares it (mirrors the auto restore-handler). Job-runner reads getAllJobs
  // ungated; config-resolver reads getConfigKey → default. Reserved owner
  // segment, guarded against a real-feature collision.
  if ([...state.entityMap.values()].some((e) => e.softDelete)) {
    if (!state.jobMap.has(SOFT_DELETE_CLEANUP_JOB)) {
      state.jobMap.set(SOFT_DELETE_CLEANUP_JOB, buildSoftDeleteCleanupJob());
    }
    if (!state.jobMap.has(SOFT_DELETE_CLEANUP_SYSTEM_JOB)) {
      state.jobMap.set(SOFT_DELETE_CLEANUP_SYSTEM_JOB, buildSoftDeleteCleanupSystemJob());
    }
    if (!state.configKeyMap.has(SOFT_DELETE_GRACE_DAYS_KEY)) {
      state.configKeyMap.set(SOFT_DELETE_GRACE_DAYS_KEY, softDeleteGraceDaysConfig);
    }
  }
}
