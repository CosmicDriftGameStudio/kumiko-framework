import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-framework/engine";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import {
  BRANDING_LOGO_FILE_FIELD,
  BRANDING_LOGO_FILE_ID,
  BRANDING_LOGO_FILE_TYPE,
  BRANDING_QN,
  BRANDING_SETTINGS_SCREEN_QN,
} from "./constants.ts";

type LogoOriginRow = {
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly fieldName: string | null;
  readonly insertedById: string | null;
};

// Only files that came in through a logo path carry a marker: the logo write route (entityType/
// entityId/fieldName fixed by logo-store) and the settings screen's upload, which the framework
// binds to the screen QN and the config key it feeds. A client can name neither marker freely:
// the upload route derives them from the screen definition and refuses callers without write
// access to the key.
export function hasBrandingLogoMarker(row: LogoOriginRow): boolean {
  if (
    row.entityType === BRANDING_LOGO_FILE_TYPE &&
    row.entityId === BRANDING_LOGO_FILE_ID &&
    row.fieldName === BRANDING_LOGO_FILE_FIELD
  ) {
    return true;
  }
  return (
    row.entityType === BRANDING_SETTINGS_SCREEN_QN &&
    row.entityId === BRANDING_QN.logoFile &&
    row.fieldName === "logoFile"
  );
}

// Files stored before the marker existed (0.427.0 logo-store) carry no entityType and were
// written by the system user. Inexact (a system-written mail attachment looks the same), so it
// only keeps stored logos serving and must never admit a new value into the config key.
function isUnmarkedSystemFile(row: LogoOriginRow): boolean {
  return row.entityType === null && row.insertedById === SYSTEM_USER_ID;
}

export function isServableBrandingLogoOrigin(row: LogoOriginRow): boolean {
  return hasBrandingLogoMarker(row) || isUnmarkedSystemFile(row);
}

async function loadLogoOriginRow(
  db: TenantDb,
  tenantId: string,
  fileRefId: string,
): Promise<LogoOriginRow | undefined> {
  const [row] = await selectMany<LogoOriginRow>(
    db,
    fileRefsTable,
    { id: fileRefId, tenantId, isDeleted: false },
    { fields: ["entityType", "entityId", "fieldName", "insertedById"], limit: 1 },
  );
  return row;
}

/** Write gate of the config key. Always tenant-bound: another tenant's FileRef is "not a logo" even if its marker matches. */
export async function isMarkedBrandingLogoFile(
  db: TenantDb,
  tenantId: string,
  fileRefId: string,
): Promise<boolean> {
  const row = await loadLogoOriginRow(db, tenantId, fileRefId);
  return row !== undefined && hasBrandingLogoMarker(row);
}

/** Read gate of the public route: also admits files stored before the marker existed. Tenant-bound like the write gate. */
export async function isServableBrandingLogoFile(
  db: TenantDb,
  tenantId: string,
  fileRefId: string,
): Promise<boolean> {
  const row = await loadLogoOriginRow(db, tenantId, fileRefId);
  return row !== undefined && isServableBrandingLogoOrigin(row);
}
