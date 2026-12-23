import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type { EntityId } from "@cosmicdrift/kumiko-types/identifiers";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "../crypto/index.ts";
import { collectSearchableSubjectFields } from "../crypto/subject-resolver.ts";
import type { TenantDb } from "../db/tenant-db.ts";
import type { Registry } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import type { SearchDocument } from "../search/types.ts";

type EntityState = Record<string, unknown>;

type SearchDocumentSource = {
  readonly registry: Registry;
  readonly db: TenantDb;
  readonly entityName: string;
  readonly entityId: EntityId;
  readonly state: EntityState;
};

const log = createFallbackLogger("kumiko:search");

/** Extensions count too: an entity can be searchable through its custom fields alone. */
export function isSearchableEntity(registry: Registry, entityName: string): boolean {
  return (
    registry.getSearchableFields(entityName).length > 0 ||
    registry.getSearchPayloadExtensions(entityName).length > 0
  );
}

/** What the search index stores for one entity; null when the entity has nothing to search for. */
export async function buildSearchDocument({
  registry,
  db,
  entityName,
  entityId,
  state,
}: SearchDocumentSource): Promise<SearchDocument | null> {
  const entity = registry.getEntity(entityName);
  if (!entity || !isSearchableEntity(registry, entityName)) return null;

  const fields: EntityState = {};
  for (const name of registry.getSearchableFields(entityName)) {
    const value = searchableValue(entity, state, name);
    if (value !== undefined) fields[name] = value;
  }

  // The entity's own values win: a custom field that happens to share a name must not replace them.
  const ownNames = new Set(Object.keys(fields));
  for (const contribute of registry.getSearchPayloadExtensions(entityName)) {
    const contributed = await contribute({ entityName, entityId, state, db });
    for (const [name, value] of Object.entries(contributed)) {
      if (Object.hasOwn(fields, name)) {
        warnOncePerKeyCollision(registry, entityName, name, ownNames.has(name));
      } else {
        fields[name] = value;
      }
    }
  }
  return { entityType: entityName, entityId, weight: entity.searchWeight ?? 1, fields };
}

/** A sub-field of an embedded one is declared as `parent_sub`; a list of them yields one value per row. */
function searchableValue(entity: EntityDefinition, state: EntityState, name: string): unknown {
  const separator = name.indexOf("_");
  const parentName = name.slice(0, separator);
  const isEmbedded = separator > 0 && entity.fields[parentName]?.type === "embedded";
  if (!isEmbedded) return state[name];

  const subName = name.slice(separator + 1);
  const parent = state[parentName];
  if (!Array.isArray(parent)) return propertyOf(parent, subName);
  const values = parent.map((row) => propertyOf(row, subName)).filter((v) => v !== undefined);
  return values.length > 0 ? values : undefined;
}

/** Personal data is encrypted in events and rows; the index needs it readable, never as ciphertext. */
export async function decryptSearchableSubjectFields(
  entityName: string,
  state: EntityState,
  registry: Registry,
): Promise<EntityState> {
  const entity = registry.getEntity(entityName);
  const names = entity ? collectSearchableSubjectFields(entity) : [];
  if (names.length === 0) return state;
  const kms = configuredPiiSubjectKms();
  if (!kms) return withoutCiphertext(state, names);
  try {
    return await decryptPiiFieldValues(state, names, kms, { requestId: "system:consumer:search" });
  } catch (err) {
    log.warn(
      `decryptSearchableSubjectFields failed for "${entityName}" — ` +
        `dropping ciphertext fields for this document instead of wedging the consumer.`,
      { err },
    );
    return withoutCiphertext(state, names);
  }
}

function withoutCiphertext(state: EntityState, names: readonly string[]): EntityState {
  const readable = { ...state };
  for (const name of names) {
    if (isPiiCiphertext(readable[name])) delete readable[name];
  }
  return readable;
}

export function hasErasedSearchableSubjectField(
  entityName: string,
  state: EntityState,
  registry: Registry,
): boolean {
  const entity = registry.getEntity(entityName);
  if (!entity) return false;
  return collectSearchableSubjectFields(entity).some((name) => state[name] === PII_ERASED_SENTINEL);
}

// Runs on every save, so a collision is reported once. Per registry, or one app or test would
// silence the warning for the next.
const warnedCollisions = new WeakMap<Registry, Set<string>>();

function warnOncePerKeyCollision(
  registry: Registry,
  entityName: string,
  name: string,
  isOwnField: boolean,
): void {
  const warned = warnedCollisions.getOrInsertComputed(registry, () => new Set());
  const collision = `${entityName}:${name}`;
  // skip: reported before
  if (warned.has(collision)) return;
  warned.add(collision);
  const collidesWith = isOwnField ? `base field "${name}"` : `earlier contributor key "${name}"`;
  log.warn(
    `searchPayloadExtension on "${entityName}" tried to overwrite ` +
      `${collidesWith} — keeping the first value. Rename the contributor key.`,
  );
}
