import type { EntityDefinition } from "../engine/types/fields.ts";
import type { TenantId } from "../engine/types/identifiers.ts";
import { isSelfPiiField } from "./is-self-pii-field.ts";
import { type SubjectId, subjectIdToKey } from "./kms-adapter.ts";
import {
  collectPiiSubjectFields,
  isRecordKeyedField,
  resolveSubjectForField,
} from "./subject-resolver.ts";

// recordOwned/self-pii resolution (subject-resolver.ts) only ever reads
// `row.id` for these two kinds — resolveRecordSubject uses opts.entityName +
// row.id, resolveSelfPiiSubject uses row.id alone — so a `{ id }`-shaped row
// (the retention sweep's hardDelete select) is enough.
//
// userOwned/tenantOwned are explicitly excluded (except a whenAbsent: "self" field
// of an ownerless row, which resolves to this row's own record key): erasing a row only destroys
// THIS row's own data, but the owning user's/tenant's key may still protect
// OTHER live rows that reference the same subject — erasing it here would
// be a silent cross-row data-loss bug.
function mayResolveToOwnRecordKey(field: EntityDefinition["fields"][string]): boolean {
  if ("tenantOwned" in field && field.tenantOwned === true) return false;
  if ("userOwned" in field && field.userOwned !== undefined) return isRecordKeyedField(field);
  return ("recordOwned" in field && field.recordOwned === true) || isSelfPiiField(field);
}

// The row's personal fields whose subject key is this row's own.
export function ownKeyFields(
  entity: EntityDefinition,
  entityName: string,
  tenantId: TenantId,
  row: Record<string, unknown>,
): readonly { readonly fieldName: string; readonly subject: SubjectId }[] {
  return collectPiiSubjectFields(entity).flatMap((fieldName) => {
    const field = entity.fields[fieldName];
    if (!field || !mayResolveToOwnRecordKey(field)) return [];
    const subject = resolveSubjectForField(entity, fieldName, row, { tenantId, entityName });
    // whenAbsent: "self" resolves to the owner's key while the row has an owner — never erased here
    const isUserOwned = "userOwned" in field && field.userOwned !== undefined;
    if (!subject || (isUserOwned && subject.kind !== "record")) return [];
    return [{ fieldName, subject }];
  });
}

export function distinctSubjects(subjects: readonly SubjectId[]): readonly SubjectId[] {
  return [...new Map(subjects.map((subject) => [subjectIdToKey(subject), subject])).values()];
}
