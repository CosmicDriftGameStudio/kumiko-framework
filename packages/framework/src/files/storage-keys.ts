import type { TenantId } from "../engine/types/identifiers.ts";
import { extractExtension } from "./file-validation.ts";

export function assertSafeStorageKey(key: string): void {
  if (key.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new Error(`storage key contains a path-traversal segment: "${key}"`);
  }
}

// Object stores (S3/MinIO) reject keys with an empty path segment, so an
// upload without an owning entity needs a placeholder id segment.
const NO_ENTITY_ID_SEGMENT = "none";

export function buildStorageKey(
  tenantId: TenantId,
  entityType: string,
  entityId: number | string | undefined,
  fieldName: string,
  fileName: string,
  uniqueId: string,
  // Set when validateFileContent normalized the upload to a different real
  // type — the storage key then reflects the sniffed type, not the user's
  // (wrong) original extension.
  extensionOverride?: string,
  // App-chosen kebab-case segment after the tenant, so an app can list its own throwaway files by prefix.
  keyCategory?: string,
): string {
  const rawExt = extensionOverride ?? extractExtension(fileName) ?? "";
  const ext = /^[A-Za-z0-9]+$/.test(rawExt) ? rawExt.toLowerCase() : "bin";
  const entitySegment = entityId === undefined || entityId === "" ? NO_ENTITY_ID_SEGMENT : entityId;
  const categorySegment =
    keyCategory === undefined ? "" : `${KEY_CATEGORY_SEGMENT}/${keyCategory}/`;
  return `${tenantId}/${categorySegment}${entityType}/${entitySegment}/${fieldName}/${uniqueId}.${ext}`;
}

// "~" is outside the identifier alphabet of entityType, so a category path can't collide with an upload's `<entityType>/` segment.
const KEY_CATEGORY_SEGMENT = "~cat";

const EXPORTS_PREFIX_SEGMENT = "exports";
const NO_BACKUP_PREFIX_SEGMENT = "nobackup";

/** Leading path of every key stored with `backup: false`; the offsite mirror excludes it (rclone `--exclude "nobackup/**"`). */
export const NO_BACKUP_STORAGE_PREFIX = `${NO_BACKUP_PREFIX_SEGMENT}/`;

/** Same layout as buildStorageKey, moved under the fixed `nobackup/` segment so one exclude rule covers every tenant. */
export function buildNoBackupStorageKey(...args: Parameters<typeof buildStorageKey>): string {
  return `${NO_BACKUP_STORAGE_PREFIX}${buildStorageKey(...args)}`;
}

export function tenantNoBackupPrefix(tenantId: TenantId): string {
  if (tenantId === NO_BACKUP_PREFIX_SEGMENT) {
    throw new Error(`tenantId "${tenantId}" collides with the reserved storage segment`);
  }
  return `${NO_BACKUP_STORAGE_PREFIX}${tenantId}/`;
}

/** True for a key a tenant's own uploads may use: `<tenant>/…` or `nobackup/<tenant>/…`. */
export function isOwnUploadKey(tenantId: string, key: string): boolean {
  return (
    key.startsWith(`${tenantId}/`) || key.startsWith(`${NO_BACKUP_STORAGE_PREFIX}${tenantId}/`)
  );
}

/** Fixed leading segment so one S3 lifecycle rule (Prefix: "exports/") can expire export bundles for every tenant without matching a buildStorageKey() upload. */
export function tenantExportPrefix(tenantId: TenantId): string {
  // A tenant named like the reserved segment would make the sweep prefix
  // "exports/" match every tenant's export bundles.
  if (tenantId === EXPORTS_PREFIX_SEGMENT) {
    throw new Error(`tenantId "${tenantId}" collides with the reserved storage segment`);
  }
  return `${EXPORTS_PREFIX_SEGMENT}/${tenantId}/`;
}

/**
 * Every storage-key prefix a tenant's binaries can live under. A tenant-destroy
 * prefix sweep must list ALL of these, not just buildStorageKey()'s
 * `${tenantId}/` — new key layouts (like tenantExportPrefix) that don't put
 * the tenant first need adding here too, or a sweep silently stops covering them.
 */
export function tenantStoragePrefixes(tenantId: TenantId): readonly string[] {
  return [`${tenantId}/`, tenantExportPrefix(tenantId), tenantNoBackupPrefix(tenantId)];
}

const KEY_CATEGORY_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** True for a key category an app may pass to createFileRefFromBytes/Stream: kebab-case, no `/`. */
export function isValidKeyCategory(keyCategory: string): boolean {
  return KEY_CATEGORY_PATTERN.test(keyCategory);
}

/**
 * Prefix of every key stored with the given `keyCategory`: `<tenant>/~cat/<category>/`, or
 * `nobackup/<tenant>/~cat/<category>/` with `backup: false`. List it to find an app's own files.
 */
export function tenantKeyCategoryPrefix(
  tenantId: TenantId,
  keyCategory: string,
  options?: { readonly backup?: false },
): string {
  if (!isValidKeyCategory(keyCategory)) {
    throw new Error(`keyCategory "${keyCategory}" must be kebab-case without "/"`);
  }
  const base = options?.backup === false ? tenantNoBackupPrefix(tenantId) : `${tenantId}/`;
  return `${base}${KEY_CATEGORY_SEGMENT}/${keyCategory}/`;
}
