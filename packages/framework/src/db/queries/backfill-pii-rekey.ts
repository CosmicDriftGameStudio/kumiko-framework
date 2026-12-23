// Stage 4: moves already-encrypted values of userOwned fields under the owner's key.
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { KeyErasedError, type SubjectId } from "../../crypto/kms-adapter.ts";
import { isPlainUserOwnedField } from "../../crypto/owner-transition-rekey.ts";
import {
  decryptPiiFieldValues,
  decryptPiiValueForSubject,
  PII_ERASED_SENTINEL,
  piiCiphertextSubject,
} from "../../crypto/pii-field-encryption.ts";
import { usableOwnerId } from "../../crypto/subject-resolver.ts";
import {
  encryptBackfillValue,
  type PiiFieldSlot,
  predictEncryptOutcome,
} from "./backfill-pii-encrypt.ts";
import {
  aggregateHasNewerValueOfField,
  type BackfillBatchScope,
  type EventRow,
  isForgottenSubject,
} from "./backfill-pii-lookups.ts";
import { resolveOwnerSubject } from "./backfill-pii-owner-resolution.ts";

type RekeyTarget = PiiFieldSlot & {
  readonly entity: EntityDefinition;
  readonly ciphertext: string;
  readonly row: EventRow;
  readonly payload: Record<string, unknown>;
  readonly subjectSource: Record<string, unknown>;
  readonly ownerFallback: Record<string, unknown> | undefined;
  readonly projectionOwnerRow: Record<string, unknown> | undefined;
};

type RekeyOutcome =
  | { readonly kind: "unchanged" }
  | { readonly kind: "erased" }
  | { readonly kind: "rekeyed"; readonly value: string };

export async function rekeyField(
  scope: BackfillBatchScope,
  target: RekeyTarget,
  counters: { erased: number; rekeyed: number },
): Promise<void> {
  const { section, field } = target;
  const rekey = await rekeyTenantKeyedValue(scope, target);
  if (rekey.kind === "rekeyed") {
    section[field] = rekey.value;
    counters.rekeyed++;
  } else if (rekey.kind === "erased") {
    section[field] = PII_ERASED_SENTINEL;
    counters.erased++;
  }
}

// In dryRun the "rekeyed" value is the untouched ciphertext (nothing is written).
async function rekeyTenantKeyedValue(
  scope: BackfillBatchScope,
  target: RekeyTarget,
): Promise<RekeyOutcome> {
  const { entity, field, ciphertext, row } = target;
  const fieldDef = entity.fields[field];
  if (fieldDef === undefined || !isPlainUserOwnedField(fieldDef)) return { kind: "unchanged" };
  if (fieldDef.userOwned.ownerField === field) return rekeySelfOwnedValue(scope, target);

  const keyedUnder = ciphertextSubjectOrNull(ciphertext);
  const userSubject = subjectToMoveTo(target, keyedUnder, fieldDef.userOwned.ownerField);
  if (userSubject === null) return { kind: "unchanged" };
  // The `previous` section of an update event is the state before it, never the latest.
  const isSupersededHistory =
    target.section === target.payload["previous"] && isPlainObject(target.payload["changes"]);
  if (
    keyedUnder?.kind === "user" &&
    (isSupersededHistory || (await aggregateHasNewerValueOfField(scope, row, field)))
  ) {
    return { kind: "unchanged" };
  }

  // decryptPiiValueForSubject refuses the jsonb format; this reader takes both formats.
  return moveUnderUserSubject(scope, userSubject, row.aggregate_id, {
    ciphertext,
    field,
    isJsonbField: fieldDef.type === "jsonb",
    readPlaintext: async () => {
      const decrypted = await decryptPiiFieldValues(
        { [field]: ciphertext },
        [field],
        scope.subjectKms,
        scope.kmsCtx,
      );
      return decrypted[field];
    },
  });
}

function subjectToMoveTo(
  target: RekeyTarget,
  keyedUnder: SubjectId | null,
  ownerField: string,
): SubjectId | null {
  if (keyedUnder?.kind === "user") {
    return currentProjectionOwnerIfOther(target, ownerField, keyedUnder.userId);
  }
  const underOwnTenantKey =
    keyedUnder?.kind === "tenant" && keyedUnder.tenantId === target.row.tenant_id;
  return underOwnTenantKey ? rekeyTargetOfTenantKeyedValue(target) : null;
}

// The field is its own owner: the key follows the value, so no event history or
// projection decides it, and a stored ciphertext must never be read as the owner id.
async function rekeySelfOwnedValue(
  scope: BackfillBatchScope,
  target: RekeyTarget,
): Promise<RekeyOutcome> {
  const { field, ciphertext, row } = target;
  const keyedUnder = ciphertextSubjectOrNull(ciphertext);
  if (keyedUnder === null) return { kind: "unchanged" };
  const ownTenantKey = keyedUnder.kind === "tenant" && keyedUnder.tenantId === row.tenant_id;
  if (!ownTenantKey && keyedUnder.kind !== "user") return { kind: "unchanged" };

  const plaintext = await decryptPiiValueForSubject(
    scope.subjectKms,
    ciphertext,
    scope.kmsCtx,
    field,
  );
  if (plaintext === PII_ERASED_SENTINEL) return { kind: "erased" };
  const ownerId = usableOwnerId(plaintext);
  if (ownerId === null) return { kind: "unchanged" };
  if (keyedUnder.kind === "user" && keyedUnder.userId === ownerId) return { kind: "unchanged" };

  return moveUnderUserSubject(scope, { kind: "user", userId: ownerId }, row.aggregate_id, {
    ciphertext,
    field,
    isJsonbField: false,
    readPlaintext: async () => plaintext,
  });
}

// For other-owned fields, forgotten and dryRun are decided before the plaintext is read;
// a self-owned field must decrypt first to learn its owner.
async function moveUnderUserSubject(
  scope: BackfillBatchScope,
  userSubject: SubjectId,
  aggregateId: string,
  stored: {
    readonly ciphertext: string;
    readonly field: string;
    readonly isJsonbField: boolean;
    readonly readPlaintext: () => Promise<unknown>;
  },
): Promise<RekeyOutcome> {
  if (await isForgottenSubject(scope, userSubject, aggregateId)) return { kind: "erased" };
  if (scope.options.dryRun) {
    return (await predictEncryptOutcome(scope, userSubject)) === "erased"
      ? { kind: "erased" }
      : { kind: "rekeyed", value: stored.ciphertext };
  }
  const plaintext = await stored.readPlaintext();
  if (plaintext === PII_ERASED_SENTINEL) return { kind: "erased" };
  try {
    const { field, isJsonbField } = stored;
    const value = await encryptBackfillValue(scope, userSubject, {
      value: plaintext,
      field,
      isJsonbField,
    });
    return { kind: "rekeyed", value };
  } catch (e) {
    if (e instanceof KeyErasedError) return { kind: "erased" };
    throw e;
  }
}

// Strict chain (payload, then projection) names the owner; an ownerless row of a
// whenAbsent: "self" field falls through to its record key. A whenAbsent: "tenant"
// result is the key the value already sits under — nothing to move.
function rekeyTargetOfTenantKeyedValue(target: RekeyTarget): SubjectId | null {
  const resolution = resolveOwnerSubject(
    target.entity,
    target.field,
    target.subjectSource,
    target.ownerFallback,
    target.projectionOwnerRow,
    target.row.tenant_id,
    target.row.aggregate_type,
  );
  if (resolution.kind !== "resolved") return null;
  const { subject } = resolution;
  return subject.kind === "user" || subject.kind === "record" ? subject : null;
}

// A value keyed under a previous owner moves to the owner the row has now. The
// projection of the event's own tenant is authoritative here: the payload of
// an old created event still names the owner the row had back then.
function currentProjectionOwnerIfOther(
  target: RekeyTarget,
  ownerField: string,
  keyedUserId: string,
): SubjectId | null {
  const owner = usableOwnerId(target.projectionOwnerRow?.[ownerField]);
  return owner === null || owner === keyedUserId ? null : { kind: "user", userId: owner };
}

// Only the row's own tenant key or a user key counts: another tenant's key is
// never decrypted here.
function ciphertextSubjectOrNull(ciphertext: string): SubjectId | null {
  try {
    return piiCiphertextSubject(ciphertext);
  } catch {
    // skip: a malformed ciphertext prefix is not ours to re-key
    return null;
  }
}
