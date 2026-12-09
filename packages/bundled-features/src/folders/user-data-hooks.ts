// EXT_USER_DATA hooks for the folder + folder-assignment entities (GDPR Art. 20
// export / Art. 17 erasure), registered by the folders feature itself. Standard
// tenant-scoped pattern, no name-stripping (a folder name is tenant data, not per-user PII).

import {
  createEntityExecutor,
  type TenantDataHookCtx,
  type TenantDestroyHookResult,
  type UserDataDeleteHook,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  archiveAndDeleteTenantRowsInBatches,
  archiveOutcomeToHookResult,
  tenantScopedDelete,
} from "../shared/index.ts";
import { folderAssignmentEntity, folderEntity } from "./entity.ts";
import { FOLDERS_FEATURE_NAME } from "./web/constants.ts";

const { table: folderTable, executor: folderExecutor } = createEntityExecutor(folderEntity);
const { table: folderAssignmentTable, executor: folderAssignmentExecutor } =
  createEntityExecutor(folderAssignmentEntity);

// Folders are tenant-scoped (no per-user owner column). Every tenant user reads
// all tenant folders in-app, so bundling them into the user's export is no new
// exposure — it gives the data subject the organisation of the loans they work with.
export const folderExportHook: UserDataExportHook = async (ctx) => {
  const rows = await ctx.db.selectMany(folderTable, { tenantId: ctx.tenantId });
  if (rows.length === 0) return null;
  return { entity: "folder", rows };
};

export const folderAssignmentExportHook: UserDataExportHook = async (ctx) => {
  // folderAssignmentEntity is softDelete: true — a cleared assignment
  // (isDeleted: true) is a removed folder membership, not something the GDPR
  // export should still surface as current data.
  const rows = await ctx.db.selectMany(folderAssignmentTable, {
    tenantId: ctx.tenantId,
    isDeleted: false,
  });
  if (rows.length === 0) return null;
  return { entity: "folder-assignment", rows };
};

export const folderDeleteHook: UserDataDeleteHook = tenantScopedDelete(folderTable, folderExecutor);
export const folderAssignmentDeleteHook: UserDataDeleteHook = tenantScopedDelete(
  folderAssignmentTable,
  folderAssignmentExecutor,
);

export const FOLDERS_TENANT_DESTROY_ARCHIVE_REASON =
  "tenant-destroy archives each folders entity's event-streams before the projection rows are deleted";

// Registered by tenant-lifecycle (folders cannot require it), so a tenant without folders must no-op.
export async function folderTenantDestroyHook(
  ctx: TenantDataHookCtx,
): Promise<TenantDestroyHookResult> {
  // skip: folders is optional for tenant-lifecycle, without it the tables do not exist
  if (!ctx.registry.getFeature(FOLDERS_FEATURE_NAME)) return { done: true };
  return archiveOutcomeToHookResult(
    await archiveAndDeleteTenantRowsInBatches(
      ctx,
      folderTable,
      "folder",
      FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
    ),
  );
}

export async function folderAssignmentTenantDestroyHook(
  ctx: TenantDataHookCtx,
): Promise<TenantDestroyHookResult> {
  // skip: folders is optional for tenant-lifecycle, without it the tables do not exist
  if (!ctx.registry.getFeature(FOLDERS_FEATURE_NAME)) return { done: true };
  return archiveOutcomeToHookResult(
    await archiveAndDeleteTenantRowsInBatches(
      ctx,
      folderAssignmentTable,
      "folder-assignment",
      FOLDERS_TENANT_DESTROY_ARCHIVE_REASON,
    ),
  );
}
