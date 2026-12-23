import { type DbConnection, selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type Registry,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, VersionConflictError } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import { SYSTEM_USER_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { executor } from "./handlers/shared.ts";
import { type TemplateResourceRow, templateResourcesTable } from "./table.ts";

const log = createFallbackLogger("template-resolver-seeding");

// WriteResult errors are plain objects, so the class instances only supply the codes.
const ALREADY_REMOVED_ERROR_CODES: ReadonlySet<string> = new Set([
  new NotFoundError("template").code,
  new VersionConflictError({ entityId: "", expectedVersion: 0, currentVersion: 0 }).code,
]);

const NOTIFICATION_SLUG_PATTERN = /^([^:]+):notify:[^:]+$/;

type OrphanVerdict = "renamed-away" | "unknown-to-registry" | "not-orphaned";

function orphanVerdictOf(registry: Registry, slug: string): OrphanVerdict {
  const feature = NOTIFICATION_SLUG_PATTERN.exec(slug)?.[1];
  if (feature === undefined) return "not-orphaned";
  const notifications = registry.getAllNotifications();
  if (notifications.has(slug)) return "not-orphaned";
  const renamedAway = Array.from(notifications.values()).some((notification) =>
    notification.renamedFrom?.includes(slug),
  );
  if (renamedAway) return "renamed-away";
  return registry.getFeature(feature) !== undefined ? "unknown-to-registry" : "not-orphaned";
}

// Seeds write as the system user; a row only the system user ever touched still holds seed text.
function isUneditedSeedRow(row: TemplateResourceRow): boolean {
  return (
    row.insertedById === SYSTEM_USER_ID &&
    (row.modifiedById === null || row.modifiedById === SYSTEM_USER_ID)
  );
}

// A notification merely unknown to this boot keeps its system row once somebody edited it.
function isRemovableOrphan(registry: Registry, row: TemplateResourceRow): boolean {
  const verdict = orphanVerdictOf(registry, row.slug);
  if (verdict === "not-orphaned") return false;
  const isKeptEdit =
    verdict === "unknown-to-registry" &&
    row.tenantId === SYSTEM_TENANT_ID &&
    !isUneditedSeedRow(row);
  if (isKeptEdit) {
    log.warn("edited system template of a notification unknown to this boot is kept", {
      slug: row.slug,
      locale: row.locale,
    });
  }
  return !isKeptEdit;
}

async function deleteOrphanedSystemRow(
  row: TemplateResourceRow,
  by: SessionUser,
  tdb: TenantDb,
): Promise<void> {
  const result = await executor.delete({ id: String(row.id) }, by, tdb);
  // skip: deleted
  if (result.isSuccess) return;
  if (!ALREADY_REMOVED_ERROR_CODES.has(result.error.code)) {
    throw new Error(
      `removeOrphanedNotificationTemplates: delete of ${row.slug} (${row.locale}) failed: ${JSON.stringify(result)}`,
    );
  }
  // A replica booting at the same time removed it first.
  log.info("orphaned notification template was already removed", {
    slug: row.slug,
    locale: row.locale,
  });
}

// A removed or renamed notification leaves its seeded system rows behind; they would keep
// showing up in the template overview. A notification that is merely unknown to this boot
// (conditional registration, older pod during a rolling deploy) only loses rows nobody edited.
// Tenant overrides may hold customer text, so they stay and are only reported. Slugs of
// unmounted features are not ours to judge.
export async function removeOrphanedNotificationTemplates(
  db: DbConnection,
  registry: Registry,
): Promise<void> {
  const rows = await selectMany<TemplateResourceRow>(db, templateResourcesTable, {
    kind: "mail",
  });
  const orphans = rows.filter((row) => isRemovableOrphan(registry, row));
  // skip: nothing orphaned
  if (orphans.length === 0) return;

  const tdb = createTenantDb({
    db,
    tenantId: SYSTEM_TENANT_ID,
    mode: "system",
    reason: "seeding removes orphaned system notification templates",
  });
  const by = createSystemUser(SYSTEM_TENANT_ID);
  for (const row of orphans.filter((orphan) => orphan.tenantId === SYSTEM_TENANT_ID)) {
    await deleteOrphanedSystemRow(row, by, tdb);
  }
  const overrides = orphans.filter((orphan) => orphan.tenantId !== SYSTEM_TENANT_ID);
  for (const [slug, group] of Map.groupBy(overrides, (row) => row.slug)) {
    log.warn("tenant template override of a notification that no longer exists is kept", {
      slug,
      count: group.length,
    });
  }
}
