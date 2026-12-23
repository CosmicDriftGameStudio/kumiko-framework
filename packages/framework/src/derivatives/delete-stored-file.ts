// Shared binary-deletion helper: deletes an original storage key plus every
// derivative rendered from it (thumbnails/resized variants — see
// derivatives-context.ts). Derivatives are never tracked anywhere but the
// storage layer: they're rendered under a deterministic key (deriveKey +
// variantSuffix) computed from the original's key, on demand, and nothing
// writes that key back onto a FileRef row. Listing the original's key-prefix
// and keeping only candidates whose suffix matches the derivative grammar,
// anchored to the original's own basename AND extension, means a
// same-directory sibling (a different file, possibly another tenant's) shares
// the list prefix but fails the extension/suffix check and is never touched.
//
// Used by both the user-data-rights-defaults forget hook and the
// data-retention hardDelete cleanup — moved here so neither copies the logic.

import type { FileContext } from "@cosmicdrift/kumiko-types/file-handle-types";
import { assertSafeStorageKey } from "../files/storage-keys.ts";
import { errorKindOf } from "../logging/error-kind.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import { derivativeListPrefix, isDerivativeKeyOf } from "./variant-key.ts";

export type StoredFileStore = {
  list(prefix: string): Promise<readonly string[]>;
  delete(key: string): Promise<void>;
};

// Wrap rather than let a raw provider error (e.g. S3 AccessDenied) surface
// unexplained — list() is a requirement on top of delete(); a bucket policy
// granting only s3:DeleteObject would otherwise fail every run instead of
// just leaving derivatives behind. Name the likely cause so an operator
// doesn't have to guess. `errorContext` names the caller for the message
// prefix (e.g. "user-data-rights-defaults:fileRef", "data-retention:hardDelete").
export async function listDerivativeKeys(
  originalKey: string,
  store: Pick<StoredFileStore, "list">,
  errorContext: string,
): Promise<readonly string[]> {
  let candidates: readonly string[];
  try {
    candidates = await store.list(derivativeListPrefix(originalKey));
  } catch (err) {
    throw new Error(
      `[${errorContext}] provider.list() failed while looking up derivatives of key=${originalKey} — forget/erasure requires list permission on the storage bucket (e.g. s3:ListBucket), not just delete. Original error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const derivativeKeys: string[] = [];
  for (const candidate of candidates) {
    if (!isDerivativeKeyOf(originalKey, candidate)) continue;
    try {
      assertSafeStorageKey(candidate);
    } catch {
      // ponytail: a listing hit that fails the storage-key grammar can't be
      // a real derivative (every derivative is written via a validated
      // write()) — skip rather than pass a malformed key to delete().
      continue;
    }
    derivativeKeys.push(candidate);
  }
  return derivativeKeys;
}

// Deletes the original key + every derivative. Returns the keys whose delete
// threw — callers fail closed on a non-empty list (delete is idempotent, so a
// retry on the next run converges). assertSafeStorageKey guards the original
// AND every derivative right before the delete call, not just at listing time.
export async function deleteStoredFileAndDerivatives(
  originalKey: string,
  store: StoredFileStore,
  errorContext: string,
): Promise<readonly string[]> {
  assertSafeStorageKey(originalKey);
  const keysToDelete = [
    originalKey,
    ...(await listDerivativeKeys(originalKey, store, errorContext)),
  ];
  const failedKeys: string[] = [];
  const log = createFallbackLogger(errorContext);
  for (const key of keysToDelete) {
    try {
      assertSafeStorageKey(key);
      await store.delete(key);
    } catch (err) {
      failedKeys.push(key);
      // Adapter text and the key can carry customer names; the error class and code are enough to triage.
      log.warn("storage delete failed", { error: errorKindOf(err) });
    }
  }
  return failedKeys;
}

// deleteStoredFileAndDerivatives through ctx.services.files for a key read from a tenant-filtered fileRef
// row. After a tenant handover the key keeps the previous tenant's prefix, which ref() and list()
// reject; every key the helper deletes is the original or one of its derivatives.
export function deleteFileRefBytes(
  files: FileContext,
  row: { readonly storageKey: string },
  errorContext: string,
): Promise<readonly string[]> {
  return deleteStoredFileAndDerivatives(
    row.storageKey,
    {
      list: () => files.listFromFileRef(row),
      delete: (key) => files.refFromFileRef({ storageKey: key }).delete(),
    },
    errorContext,
  );
}
