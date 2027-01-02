// Boot checks on what an entity declares about its fields.

import type { EntityDefinition, FieldAccess } from "@cosmicdrift/kumiko-types/fields";
import { holdsFileRefs } from "../../files/file-field-slots.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_STRUCTURE_RULES } from "./entity-structure-rules.ts";

// --- extendSchema column collision detection ---

export function validateExtendSchemaCollisions(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    const existingFields = new Set(Object.keys(entity.fields));

    // Check if any registered extension would collide with existing fields
    for (const ext of Object.values(feature.registrarExtensions)) {
      if (!ext.extendSchema) continue;
      const extraFields = ext.extendSchema(entityName);
      for (const fieldName of Object.keys(extraFields)) {
        if (existingFields.has(fieldName)) {
          throw bootRuleError(ENTITY_STRUCTURE_RULES.extendSchemaCollision, {
            message: `extendSchema column "${fieldName}" conflicts with existing field on entity "${entityName}". Rename the extension column or the entity field.`,
          });
        }
      }
    }
  }
}

// --- derivedFields / fields collision detection ---
//
// augmentDerivedFields (entity-handlers.ts) does `{...row}` then
// `out[fieldName] = def.derive(row, ctx)` — a derivedFields key that matches a
// stored field name silently overwrites the real, persisted value with the
// derived one on every read, without a boot or runtime error. Reject it here,
// analogous to the extendSchema collision check above.
export function validateDerivedFieldCollisions(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    if (!entity.derivedFields) continue;
    const fieldNames = new Set(Object.keys(entity.fields));
    for (const derivedName of Object.keys(entity.derivedFields)) {
      if (fieldNames.has(derivedName)) {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.derivedFieldCollision, {
          message:
            `Entity "${entityName}": derivedFields key "${derivedName}" conflicts with a stored ` +
            `field of the same name — the derived value would silently overwrite the real one on every read. Rename the derivedFields key or the stored field.`,
        });
      }
    }
  }
}

/** Returns whether the feature declares any encrypted field. */
export function validateEncryptedFields(feature: FeatureDefinition): boolean {
  let found = false;
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      // Both string-typed fields can be encrypted.
      if (field.type !== "text" && field.type !== "longText") continue;
      if (!field.encrypted) continue;
      found = true;
      // The conflicting flags exist only on `text`; `longText` does not have them at the type level.
      if (field.type === "text") assertNoCiphertextQueries(field, fieldName, entityName);
    }
  }
  return found;
}

function assertNoCiphertextQueries(
  field: Extract<EntityDefinition["fields"][string], { type: "text" }>,
  fieldName: string,
  entityName: string,
): void {
  if (field.searchable) {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.encryptedSearchable, {
      message: `Field "${fieldName}" on entity "${entityName}" cannot be both encrypted and searchable. Drop searchable: true or remove the encryption.`,
    });
  }
  if (field.sortable) {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.encryptedSortable, {
      message: `Field "${fieldName}" on entity "${entityName}" cannot be both encrypted and sortable. Drop sortable: true or remove the encryption.`,
    });
  }
  // AES-GCM draws a fresh random IV per call, so the ciphertext is
  // non-deterministic — an equality filter on it never matches, even
  // against the identical plaintext.
  if (field.filterable) {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.encryptedFilterable, {
      message:
        `Field "${fieldName}" on entity "${entityName}" cannot be both encrypted and filterable ` +
        `— non-deterministic ciphertext never matches an equality filter. Drop filterable: true or remove the encryption.`,
    });
  }
}

// --- Searchable fields with restricted read access ---

// The search index is tenant-wide, not per-role: `search` matches every
// searchable field and `filterReadFields` only strips the response afterwards.
// A role that cannot read the field could still guess its value from match
// counts, so the combination is rejected until the index can filter per role.
function isUnrestrictedReadAccess(access: FieldAccess | undefined): boolean {
  const readAccess = access?.read;
  if (readAccess === undefined) return true;
  return Array.isArray(readAccess) ? readAccess.length === 0 : Object.keys(readAccess).length === 0;
}

function throwSearchableRestricted(subject: string, entityName: string): never {
  throw bootRuleError(ENTITY_STRUCTURE_RULES.searchableRestrictedRead, {
    message:
      `${subject} on entity "${entityName}" cannot be searchable with a restricted ` +
      "access.read — the search index is not filtered per role, so search matches would leak " +
      'the value to roles that cannot read it. Drop `searchable`/`find: "fuzzy"` or `access.read`.',
  });
}

export function validateSearchableFieldReadAccess(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (isRestrictedSearchableText(field)) {
        throwSearchableRestricted(`Field "${fieldName}"`, entityName);
      }
      if (field.type !== "embedded") continue;
      for (const [subName, subField] of Object.entries(field.schema)) {
        if (subField.searchable !== true) continue;
        if (isUnrestrictedReadAccess(field.access) && isUnrestrictedReadAccess(subField.access)) {
          continue;
        }
        throwSearchableRestricted(`Field "${fieldName}.${subName}"`, entityName);
      }
    }
  }
}

function isRestrictedSearchableText(field: EntityDefinition["fields"][string]): boolean {
  if (field.type !== "text" && field.type !== "longText") return false;
  return field.searchable === true && !isUnrestrictedReadAccess(field.access);
}

// When a field with `type: "timestamp"` has a `locatedBy` marker, the
// referenced field must exist in the same entity AND have type `tz`.
// Otherwise neither the DB wrapper nor the JSON serializer knows which TZ
// belongs to the wall clock → silent data loss when reading in another
// server TZ.
//
// Manual construction is the most common source of conflicts:
//   { foo: { type: "timestamp", locatedBy: "fooTz" } }
// without declaring the `fooTz` field. `createLocatedTimestampField()`
// instead creates ONE field of type "locatedTimestamp" — using it avoids
// this validator.
export function validateLocatedTimestamps(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (field.type !== "timestamp" || field.locatedBy === undefined) continue;
      const referenced = entity.fields[field.locatedBy];
      if (!referenced) {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.locatedByMissingField, {
          message:
            `Feature "${feature.name}", entity "${entityName}": field "${fieldName}" has ` +
            `locatedBy: "${field.locatedBy}" but no field with that name exists in the entity. ` +
            `Either declare the tz-field, or use createLocatedTimestampField() ` +
            `to create a single located-timestamp field instead.`,
        });
      }
      if (referenced.type !== "tz") {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.locatedByNotTz, {
          message:
            `Feature "${feature.name}", entity "${entityName}": field "${fieldName}" has ` +
            `locatedBy: "${field.locatedBy}" but that field is type "${referenced.type}", ` +
            `expected "tz". The locatedBy marker must point to a tz-field (IANA-zone slot).`,
        });
      }
    }
  }
}

// The renderer looks the named field up among the values of the same form, so a wrong name would
// silently drop the bound.
export function validateNotBefore(feature: FeatureDefinition): void {
  const forms = [
    ...Object.entries(feature.entities ?? {}).map(
      ([name, entity]) => [`entity "${name}"`, entity.fields] as const,
    ),
    ...Object.values(feature.screens ?? {}).flatMap((screen) =>
      screen.type === "actionForm" ? [[`screen "${screen.id}"`, screen.fields] as const] : [],
    ),
  ];
  for (const [where, fields] of forms) {
    for (const [fieldName, field] of Object.entries(fields)) {
      if (field.type !== "timestamp" || field.notBefore === undefined) continue;
      const start = fields[field.notBefore];
      // Wall-clock times of different places cannot be compared as instants.
      const comparable =
        start?.type === "timestamp" &&
        field.locatedBy === undefined &&
        start.locatedBy === undefined;
      if (field.notBefore !== fieldName && comparable) continue;
      throw bootRuleError(ENTITY_STRUCTURE_RULES.notBeforeTarget, {
        message:
          `Feature "${feature.name}", ${where}: field "${fieldName}" has notBefore: ` +
          `"${field.notBefore}", which is not another timestamp field there, ` +
          "or one of the two has locatedBy.",
      });
    }
  }
}

export function validateFileFields(feature: FeatureDefinition): boolean {
  return Object.values(feature.entities ?? {}).some((entity) =>
    Object.values(entity.fields).some((field) => holdsFileRefs(field)),
  );
}

type TransitionMap = NonNullable<EntityDefinition["transitions"]>[string];

type TransitionSite = {
  readonly featureName: string;
  readonly entityName: string;
  readonly fieldName: string;
};

export function validateTransitions(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    for (const [fieldName, transitionMap] of Object.entries(entity.transitions ?? {})) {
      const site = { featureName: feature.name, entityName, fieldName };
      validateTransitionMap(site, entity.fields[fieldName], transitionMap);
    }
  }
}

function validateTransitionMap(
  { featureName, entityName, fieldName }: TransitionSite,
  field: EntityDefinition["fields"][string] | undefined,
  transitionMap: TransitionMap,
): void {
  if (!field) {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.transitionUnknownField, {
      message: `Transitions defined for unknown field "${fieldName}" on entity "${entityName}" in feature "${featureName}"`,
    });
  }

  if (field.type !== "select") {
    throw bootRuleError(ENTITY_STRUCTURE_RULES.transitionFieldNotSelect, {
      message: `Transitions defined for field "${fieldName}" on entity "${entityName}" but field type is "${field.type}" (must be "select")`,
    });
  }

  const validOptions = new Set<string>(field.options);

  // Check all states in the transition map
  for (const [from, targets] of Object.entries(transitionMap)) {
    if (!validOptions.has(from)) {
      throw bootRuleError(ENTITY_STRUCTURE_RULES.transitionStateNotOption, {
        message: `Transition state "${from}" on "${entityName}.${fieldName}" is not a valid option. Valid: ${[...validOptions].join(", ")}`,
      });
    }
    for (const to of targets) {
      if (!validOptions.has(to)) {
        throw bootRuleError(ENTITY_STRUCTURE_RULES.transitionTargetNotOption, {
          message: `Transition target "${to}" (from "${from}") on "${entityName}.${fieldName}" is not a valid option. Valid: ${[...validOptions].join(", ")}`,
        });
      }
    }
  }
}
