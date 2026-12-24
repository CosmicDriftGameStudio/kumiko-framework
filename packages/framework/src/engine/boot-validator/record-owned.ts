import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { isSelfPiiField } from "../../crypto/is-self-pii-field.ts";
import { isRecordKeyedField } from "../../crypto/subject-resolver.ts";
import { parseRefTargetEntityName } from "../parse-ref-target.ts";
import type { EntityDefinition, ResolvedPiiFlags } from "../types/fields.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { ENTITY_DECLARATION_RULES } from "./entity-declaration-rules.ts";

// A recordOwned field (or one with whenAbsent: "self") is encrypted under `record:<entity>:<id>` (kms-adapter-types.ts)
// and forgetSubject's subjectIdSchema (crypto/kms-adapter.ts) requires that id
// to be a UUID — an entity with idType: "serial" would encrypt the field but
// could never satisfy a forget-subject request for it.
export function validateRecordOwnedSubjects(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    if (entity.idType !== "serial") continue;

    for (const [fieldName, field] of Object.entries(entity.fields)) {
      const annot = field as ResolvedPiiFlags; // @cast-boundary schema-walk
      if (annot.recordOwned !== true && annot.userOwned?.whenAbsent !== "self") continue;

      throw bootRuleError(ENTITY_DECLARATION_RULES.recordOwnedSerialId, {
        message: `[Feature ${feature.name}] entity "${entityName}" field "${fieldName}" is recordOwned (or whenAbsent: "self") but the entity declares idType: "serial" — the record subject key is "record:${entityName}:<id>" and forgetSubject validates that id as a UUID, so this field would be encrypted but could never be shredded. Set idType: "uuid" on entity "${entityName}", or give field "${fieldName}" a different personal stance (personal: "self" / "tenant" / { of: "<field>" }).`,
      });
    }
  }
}

// Forgetting the owner erases the row's record key (recordSubjectsOwnedByUser), so that key may hold only that owner's data.
export function validateRecordKeyHeldByOneOwner(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    const selfOwnerFields = new Set<string>();
    const recordOwnedFields: string[] = [];
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if ("recordOwned" in field && field.recordOwned === true) recordOwnedFields.push(fieldName);
      if ("userOwned" in field && field.userOwned?.whenAbsent === "self") {
        selfOwnerFields.add(field.userOwned.ownerField);
      }
    }
    if (selfOwnerFields.size === 0) continue;
    const owners = [...selfOwnerFields].map((name) => `"${name}"`).join(", ");
    if (recordOwnedFields.length > 0) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.recordKeyOneOwner, {
        message: `[Feature ${feature.name}] entity "${entityName}" has whenAbsent: "self" fields of owner field ${owners} and recordOwned field(s) ${recordOwnedFields.map((n) => `"${n}"`).join(", ")} — both sit under the record key "record:${entityName}:<id>", so forgetting the owner would erase the record's own data. Give the owner-keyed fields whenAbsent: "tenant", or keep the recordOwned data on a separate entity.`,
      });
    }
    if (selfOwnerFields.size > 1) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.recordKeyOneOwner, {
        message: `[Feature ${feature.name}] entity "${entityName}" uses whenAbsent: "self" with several owner fields (${owners}) — they share the record key "record:${entityName}:<id>", so forgetting one owner would erase the others' data. Use one owner field for all whenAbsent: "self" fields, or give the others whenAbsent: "tenant".`,
      });
    }
  }
}

const FILE_FIELD_TYPES: ReadonlySet<string> = new Set(["file", "image", "files", "images"]);

function hasForeignKey(field: object): boolean {
  return (
    propertyOf(field, "pii") === true ||
    propertyOf(field, "tenantOwned") === true ||
    propertyOf(field, "userOwned") !== undefined
  );
}

function isStoredAsCiphertext(field: object): boolean {
  return (
    hasForeignKey(field) ||
    propertyOf(field, "recordOwned") === true ||
    propertyOf(field, "encrypted") === true ||
    propertyOf(field, "sensitive") === true
  );
}

// Allow-list: a field is plain non-personal (personal: false) or keyed on the row's own record key.
// "self" is refused too, because user:<id> can be a real account's key.
function isPersonalDataOutlivingRow(field: object): boolean {
  if (hasForeignKey(field)) return true;
  if (propertyOf(field, "recordOwned") === true) return false;
  if (propertyOf(field, "encrypted") === true || propertyOf(field, "sensitive") === true)
    return true;
  return (
    propertyOf(field, "allowPlaintext") !== undefined &&
    propertyOf(field, "anonymize") !== undefined
  );
}

// Destroying the referenced tenant forgets the row and erases its record key. Anything encrypted under
// another key, any plaintext personal data or any file would stay readable in the old events or storage.
export function validateEntityTenantRef(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    if (entity.tenantRef === undefined) continue;
    const where = `[Feature ${feature.name}] entity "${entityName}" declares tenantRef "${entity.tenantRef}"`;
    const refField = entity.fields[entity.tenantRef];
    if (refField === undefined || (refField.type !== "text" && refField.type !== "reference")) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefFieldInvalid, {
        message: `${where} but that is not a text or reference field of the entity. Point tenantRef at a text or reference field that stores a tenant id.`,
      });
    }
    if (isStoredAsCiphertext(refField)) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefFieldInvalid, {
        message: `${where} but that field is personal and encrypted, so a lookup would compare ciphertext with the tenant id and the destruction would silently delete nothing. Declare the field with personal: false and a reason such as "technical_reference".`,
      });
    }
    if (isPersonalDataOutlivingRow(refField)) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefFieldInvalid, {
        message: `${where} but that field is plaintext personal data with an anonymize function, so its old events would stay readable after the tenant is destroyed. Declare the field with personal: false, a reason such as "technical_reference" and no anonymize.`,
      });
    }
    if (entity.retention?.strategy === "blockDelete") {
      throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefBlockDelete, {
        message: `${where} and retention.strategy "blockDelete" — the destruction would have to delete a row the retention policy forbids deleting. Remove tenantRef, or choose a retention strategy that allows deleting the row.`,
      });
    }
    for (const [fieldName, field] of Object.entries(entity.fields)) {
      if (FILE_FIELD_TYPES.has(field.type)) {
        throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefFileField, {
          message: `${where} and field "${fieldName}" holds a file: its fileRef and bytes would stay after the row is forgotten. Keep files on another entity or drop tenantRef.`,
        });
      }
      if (isPersonalDataOutlivingRow(field)) {
        throw bootRuleError(ENTITY_DECLARATION_RULES.tenantRefSharedKeyField, {
          message: `${where} and field "${fieldName}" is personal data that outlives the row (self, tenant or user key, encrypted without a record key, or plaintext with anonymize), so its old events would stay readable after the referenced tenant is destroyed. Use personal: { of: "id" } for the field, make it personal: false without anonymize, or drop tenantRef.`,
        });
      }
    }
  }
}

function hasOwnKey(entity: EntityDefinition): boolean {
  return Object.values(entity.fields).some(
    (field) => isSelfPiiField(field) || isRecordKeyedField(field),
  );
}

export function validateForgetWithSubject(feature: FeatureDefinition): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    if (entity.forgetWithSubject !== true) continue;

    if (!hasOwnKey(entity)) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.forgetWithSubjectWithoutSubjectField, {
        message: `[Feature ${feature.name}] entity "${entityName}" declares forgetWithSubject but has no personal: "self" or record-keyed field — no forget can name its row as a subject. Give the entity a personal: "self" or personal: { of: "id" } field, or remove forgetWithSubject.`,
      });
    }

    if (entity.retention?.strategy === "blockDelete") {
      throw bootRuleError(ENTITY_DECLARATION_RULES.forgetWithSubjectBlockDelete, {
        message: `[Feature ${feature.name}] entity "${entityName}" declares forgetWithSubject and retention.strategy "blockDelete" — a forget would have to delete a row the retention policy forbids deleting. Remove forgetWithSubject, or choose a retention strategy that allows deleting the row.`,
      });
    }
  }
}

// Fields encrypted under user:<id of a row of entityName>. Only a reference names its target entity.
function fieldsKeyedByRowOf(
  entityName: string,
  features: readonly FeatureDefinition[],
): readonly string[] {
  return features.flatMap((feature) =>
    Object.entries(feature.entities ?? {}).flatMap(([holderName, { fields }]) =>
      Object.entries(fields).flatMap(([fieldName, field]) => {
        const ownerField = "userOwned" in field ? field.userOwned?.ownerField : undefined;
        const owner = ownerField === undefined ? undefined : fields[ownerField];
        return owner?.type === "reference" && parseRefTargetEntityName(owner.entity) === entityName
          ? [
              `[Feature ${feature.name}] entity "${holderName}" field "${fieldName}" (personal: { of: "${ownerField}" })`,
            ]
          : [];
      }),
    ),
  );
}

export function validateKeyDiesWithRow(
  feature: FeatureDefinition,
  features: readonly FeatureDefinition[],
): void {
  for (const [entityName, entity] of Object.entries(feature.entities ?? {})) {
    if (entity.keyDiesWithRow !== true) continue;
    const where = `[Feature ${feature.name}] entity "${entityName}" declares keyDiesWithRow`;

    if (!hasOwnKey(entity)) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.keyDiesWithRowWithoutOwnKey, {
        message: `${where} but has no personal: "self" or record-keyed field, so its row has no key that could be destroyed. Give the entity a personal: "self" or personal: { of: "id" } field, or remove keyDiesWithRow.`,
      });
    }
    if (entity.retention?.strategy === "blockDelete") {
      throw bootRuleError(ENTITY_DECLARATION_RULES.keyDiesWithRowBlockDelete, {
        message: `${where} and retention.strategy "blockDelete", but destroying the key makes the data unreadable that the retention policy keeps. Remove keyDiesWithRow, or choose a retention strategy that allows deleting the row.`,
      });
    }
    const sharedWith = fieldsKeyedByRowOf(entityName, features);
    if (sharedWith.length > 0) {
      throw bootRuleError(ENTITY_DECLARATION_RULES.keyDiesWithRowSharedKey, {
        message: `${where}, but its key "user:<id>" also encrypts ${sharedWith.join(", ")}. Forgetting the row would make that data unreadable. Remove keyDiesWithRow, or give those fields another personal stance.`,
      });
    }
  }
}
