import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  isRateLimitDisabled,
  type QueryHandlerDef,
  type WriteHandlerDef,
} from "@cosmicdrift/kumiko-types/handlers";
import { hasSearchablePlaintext, isSensitiveLabelField } from "../db/entity-field-encryption.ts";
import { parseRefTargetEntityName } from "./parse-ref-target.ts";
import type {
  RegistryState,
  SearchableReferenceField,
  SortableReferenceField,
} from "./registry-state.ts";
import type { ReferenceFieldDef } from "./types/index.ts";

type ReferenceFieldSite = {
  readonly entityName: string;
  readonly fieldName: string;
  readonly field: ReferenceFieldDef;
};

export function buildSearchableSortableCaches(state: RegistryState): void {
  for (const [name, entity] of state.entityMap) {
    state.searchableFieldsCache.set(name, searchableFieldNames(entity));
    state.sortableFieldsCache.set(name, sortableFieldNames(entity));
    cacheReferenceFields(state, name, entity);
  }
}

// longText becomes searchable only through `find: "fuzzy"` (indexed in chunks by the SearchAdapter).
function isSearchableStringField(field: EntityDefinition["fields"][string]): boolean {
  return (field.type === "text" || field.type === "longText") && field.searchable === true;
}

function searchableFieldNames(entity: EntityDefinition): readonly string[] {
  return Object.entries(entity.fields).flatMap(([fieldName, field]) => {
    if (field.type === "embedded") {
      return Object.entries(field.schema)
        .filter(([, subField]) => subField.searchable === true)
        .map(([subName]) => `${fieldName}_${subName}`);
    }
    return isSearchableStringField(field) ? [fieldName] : [];
  });
}

function sortableFieldNames(entity: EntityDefinition): readonly string[] {
  return Object.entries(entity.fields)
    .filter(([, field]) => field.type === "text" && field.sortable === true)
    .map(([fieldName]) => fieldName);
}

// One pass over the fields, so the first misconfigured field in declaration order is reported.
function cacheReferenceFields(
  state: RegistryState,
  entityName: string,
  entity: EntityDefinition,
): void {
  const searchable: SearchableReferenceField[] = [];
  const sortable: SortableReferenceField[] = [];
  for (const [fieldName, field] of Object.entries(entity.fields)) {
    if (field.type !== "reference") continue;
    const site = { entityName, fieldName, field };
    if (field.searchable === true) {
      searchable.push(buildSearchableReferenceField(site, state.entityMap));
    }
    if (field.sortable === true) sortable.push(buildSortableReferenceField(site));
  }
  state.searchableReferencesCache.set(entityName, searchable);
  state.sortableReferencesCache.set(entityName, sortable);
}

// labelField defaults to "id" (a UUID column) elsewhere, but a
// searchable reference ILIKEs the label column — an implicit or explicit
// "id" default would 500 on every search request. Fail at boot.
function buildSearchableReferenceField(
  { entityName, fieldName, field }: ReferenceFieldSite,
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
  if (targetEntity !== undefined && !canMatchLabel(targetEntity, field.labelField)) {
    throw new Error(
      `[Entity ${entityName}] field "${fieldName}": searchable reference targets ` +
        `"${targetEntityName}.${field.labelField}", which is encrypted/PII and not itself ` +
        `searchable — there is no plaintext anywhere to match a search term against. Mark ` +
        `"${targetEntityName}.${field.labelField}" searchable: true (add find: "fuzzy" if it ` +
        `also carries a personal annotation, so it lands in the derived search index) or ` +
        `remove searchable from "${fieldName}".`,
    );
  }
  return { fieldName, targetEntityName, labelField: field.labelField };
}

function canMatchLabel(target: EntityDefinition, labelField: string): boolean {
  return !isSensitiveLabelField(target, labelField) || hasSearchablePlaintext(target, labelField);
}

// ORDER BY runs against the referenced row's label column, so the
// same explicit-labelField requirement as searchable applies — ordering by the
// "id" default would be a UUID order that looks deliberate to the user.
function buildSortableReferenceField({
  entityName,
  fieldName,
  field,
}: ReferenceFieldSite): SortableReferenceField {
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

export function buildIncomingRelations(state: RegistryState): void {
  for (const [sourceEntity, rels] of state.relationMap) {
    for (const [relationName, relation] of Object.entries(rels)) {
      state.incomingRelationsCache
        .getOrInsertComputed(relation.target, () => [])
        .push({ sourceEntity, relationName, relation });
    }
  }
}

// Lets the boot path skip wiring the RateLimitResolver (and its Redis Lua script) when nobody
// opted in. `{ disabled: true }` is an opt-out, and the systemScope default only applies once a
// resolver exists, so neither counts.
export function computeHasRateLimitedHandler(state: RegistryState): void {
  const handlers = [...state.writeHandlerMap.values(), ...state.queryHandlerMap.values()];
  state.hasRateLimitedHandlerCached = handlers.some(declaresRateLimit);
}

function declaresRateLimit(handler: WriteHandlerDef | QueryHandlerDef): boolean {
  if (handler.additionalRateLimits !== undefined) return true;
  return handler.rateLimit !== undefined && !isRateLimitDisabled(handler.rateLimit);
}
