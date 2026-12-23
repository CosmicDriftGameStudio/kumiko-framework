import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import { requestContext } from "../api/request-context.ts";
import {
  collectPiiEncryptedFields,
  collectPiiSubjectFields,
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  encryptPiiFieldValues,
  KeyErasedError,
  type KmsContext,
  type LocalKeyKmsAdapter,
} from "../crypto/index.ts";
import { personalFieldsRekeyedOnOwnerTransition } from "../crypto/owner-transition-rekey.ts";
import { readEachSubjectKeyOnce } from "../crypto/pii-field-encryption.ts";
import type { SessionUser, TenantId } from "../engine/types/index.ts";
import { subjectErasedConflict } from "../errors/index.ts";
import {
  collectEncryptedFieldNames,
  decryptEntityFieldValues,
  encryptEntityFieldValues,
  logUndecryptableField,
  resolveEntityFieldEncryption,
} from "./entity-field-encryption.ts";
import type { EventStoreExecutorOptions } from "./event-store-executor.ts";
import type { ExecutorContext } from "./event-store-executor-context.ts";

export function executorFieldCrypto(entity: EntityDefinition, options: EventStoreExecutorOptions) {
  const { entityName } = options;
  const encryptedFields = collectEncryptedFieldNames(entity);
  const piiSubjectFields = collectPiiEncryptedFields(entity);
  // Decrypt keeps file-reference fields: rows and event payloads written by
  // the old backfill may hold ciphertext there, and decrypt passes plaintext
  // through untouched.
  const piiDecryptFields = collectPiiSubjectFields(entity);

  const fieldCipher = () => options.encryption ?? resolveEntityFieldEncryption();

  // No adapter configured = crypto-shredding off; pii fields stay plaintext
  // (previous behavior). The hard boot gate ships with the prod-grade
  // PgKmsAdapter.
  function piiKms(): LocalKeyKmsAdapter | undefined {
    return options.kms ?? configuredPiiSubjectKms();
  }

  function kmsContextFor(user?: SessionUser, keyTenantId?: TenantId): KmsContext {
    return {
      requestId: requestContext.get()?.requestId ?? "event-store-executor",
      ...(user && { tenantId: keyTenantId ?? user.tenantId, userId: String(user.id) }),
    };
  }

  // Async on purpose: the envelope cipher wraps/unwraps DEKs via the
  // MasterKeyProvider. Callers MUST await — a missed await here writes
  // "[object Promise]" into the projection, which the Promise return
  // types turn into a compile error at every call site.
  const encryptForStorage: ExecutorContext["encryptForStorage"] = async (row, user, opts) => {
    let out = row;
    if (encryptedFields.size > 0) {
      out = await encryptEntityFieldValues(out, encryptedFields, fieldCipher(), {
        ...(opts?.onlyKeys !== undefined && { onlyKeys: opts.onlyKeys }),
      });
    }
    const kms = piiKms();
    if (piiSubjectFields.length > 0 && kms) {
      const { keyTenantId, ...piiOptions } = opts ?? {};
      try {
        out = await encryptPiiFieldValues(
          out,
          entity,
          piiSubjectFields,
          kms,
          kmsContextFor(user, keyTenantId),
          { ...piiOptions, tenantId: keyTenantId ?? user.tenantId, entityName },
        );
      } catch (e) {
        if (e instanceof KeyErasedError) throw subjectErasedConflict(e);
        throw e;
      }
    }
    return out;
  };

  // Mirror of encryptForStorage IN REVERSE — a field that carries both
  // `encrypted: true` and a subject marker (userOwned/tenantOwned/pii) is
  // written as PII(envelope(plaintext)) (envelope wraps first, PII wraps
  // that as its outer layer). Decrypt must peel the OUTER layer first: PII
  // unwrap before envelope decrypt, or the envelope cipher chokes on a
  // still-PII-wrapped string (auth-mfa.totpSecret/recoveryCodes combine both
  // markers; see pii-subject-encryption.integration.test.ts).
  const decryptForRead: ExecutorContext["decryptForRead"] = async (row, opts) => {
    let out = row;
    const kms = piiKms();
    if (piiDecryptFields.length > 0 && kms) {
      const subjectKeys = opts?.subjectKeys ?? kms;
      out = await decryptPiiFieldValues(out, piiDecryptFields, subjectKeys, kmsContextFor());
    }
    if (encryptedFields.size > 0) {
      const degrade = opts?.degradeUndecryptable;
      out = await decryptEntityFieldValues(
        out,
        encryptedFields,
        fieldCipher(),
        degrade && {
          onFieldError: (field, error) => {
            logUndecryptableField({ entityName, rowId: row["id"], field, error });
            degrade(field);
          },
        },
      );
    }
    return out;
  };

  const subjectKeysForOneRead: ExecutorContext["subjectKeysForOneRead"] = () => {
    const kms = piiKms();
    return kms ? { subjectKeys: readEachSubjectKeyOnce(kms) } : {};
  };

  const ownerTransitionRekeys: ExecutorContext["ownerTransitionRekeys"] = (
    previous,
    mergedNew,
    submittedChanges,
  ) => {
    if (piiSubjectFields.length === 0 || !piiKms()) return {};
    return personalFieldsRekeyedOnOwnerTransition(entity, previous, mergedNew, submittedChanges);
  };

  const isStoredEncrypted = (field: string): boolean =>
    encryptedFields.has(field) || piiSubjectFields.includes(field);

  return {
    isStoredEncrypted,
    encryptForStorage,
    decryptForRead,
    subjectKeysForOneRead,
    ownerTransitionRekeys,
  };
}
