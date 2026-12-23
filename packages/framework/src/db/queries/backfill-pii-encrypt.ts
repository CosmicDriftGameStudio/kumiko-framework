import { KeyErasedError, KeyNotFoundError, type SubjectId } from "../../crypto/kms-adapter.ts";
import {
  encryptPiiJsonValueForSubject,
  encryptPiiValueForSubject,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "../../crypto/pii-field-encryption.ts";
import { type BackfillBatchScope, isForgottenSubject } from "./backfill-pii-lookups.ts";

export type FieldOutcome = "unchanged" | "encrypted" | "erased";

export type PiiFieldSlot = {
  readonly section: Record<string, unknown>;
  readonly field: string;
};

export async function encryptField(
  scope: BackfillBatchScope,
  { section, field, isJsonbField = false }: PiiFieldSlot & { readonly isJsonbField?: boolean },
  subject: SubjectId,
  aggregateId: string,
): Promise<FieldOutcome> {
  const value = section[field];
  if (value === null || value === undefined) return "unchanged";
  if (!isBackfillCandidate(value, isJsonbField)) return "unchanged";
  if (await isForgottenSubject(scope, subject, aggregateId)) {
    section[field] = PII_ERASED_SENTINEL;
    return "erased";
  }
  if (scope.options.dryRun) return predictEncryptOutcome(scope, subject);
  try {
    section[field] = await encryptBackfillValue(scope, subject, { value, field, isJsonbField });
    return "encrypted";
  } catch (e) {
    if (e instanceof KeyErasedError) {
      section[field] = PII_ERASED_SENTINEL;
      return "erased";
    }
    throw e;
  }
}

// getKey alone never mints (unlike getOrCreateDek → createKey on the real
// path) — a real run's outcome is fully determined by whether a key
// already exists, so probing it read-only predicts the outcome without
// writing to the subject-keys store.
export async function predictEncryptOutcome(
  scope: BackfillBatchScope,
  subject: SubjectId,
): Promise<FieldOutcome> {
  try {
    await scope.subjectKms.getKey(subject, scope.kmsCtx);
    return "encrypted";
  } catch (e) {
    if (e instanceof KeyErasedError) return "erased";
    if (e instanceof KeyNotFoundError) return "encrypted";
    throw e;
  }
}

// Text fields only hold strings; a jsonb field holds any JSON value, scalars included.
// Ciphertext and the erased sentinel are already handled.
function isBackfillCandidate(value: unknown, isJsonbField: boolean): boolean {
  if (typeof value === "string") return !isPiiCiphertext(value) && value !== PII_ERASED_SENTINEL;
  return isJsonbField || (typeof value === "object" && value !== null);
}

export function encryptBackfillValue(
  { subjectKms, kmsCtx }: BackfillBatchScope,
  subject: SubjectId,
  plain: { readonly value: unknown; readonly field: string; readonly isJsonbField: boolean },
): Promise<string> {
  const { value, field, isJsonbField } = plain;
  return typeof value === "string" && !isJsonbField
    ? encryptPiiValueForSubject(subjectKms, subject, value, kmsCtx, field)
    : encryptPiiJsonValueForSubject(subjectKms, subject, value, kmsCtx, field);
}
