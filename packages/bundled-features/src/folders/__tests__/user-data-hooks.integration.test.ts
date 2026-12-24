import { expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  folderAssignmentDeleteHook,
  folderAssignmentExportHook,
  folderDeleteHook,
} from "../user-data-hooks.ts";
import { foldersStage } from "./folders-stage.ts";

const { stack, createFolder, filedDoc, folders, stored, unfile } = foldersStage();

const hookContext = ({ tenantId, id: userId }: SessionUser) => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

test("the export holds the filed doc, not the one that was unfiled", async () => {
  const admin = userOfNewTenant();
  const folderId = await createFolder(admin);
  const kept = await filedDoc(admin, folderId);
  const unfiled = await filedDoc(admin, folderId);
  expect(await unfile(admin, unfiled)).toBe("200");

  const exported = await folderAssignmentExportHook(hookContext(admin));
  expect(exported?.entity).toBe("folder-assignment");
  expect(exported?.rows).toMatchObject([{ entityId: kept, folderId }]);
});

// Folders have no owner column: forgetting one user of a shared tenant keeps the others' folders.
test.each([
  ["multi-user", "delete", 1],
  ["single-user", "anonymize", 1],
  ["single-user", "delete", 0],
] as const)("in a %s tenant the strategy %s leaves %d folder", async (tenantModel, how, left) => {
  const [admin, stranger] = [userOfNewTenant(), userOfNewTenant()];
  for (const user of [admin, stranger]) await filedDoc(user, await createFolder(user));

  const ctx = { ...hookContext(admin), tenantModel };
  await folderDeleteHook(ctx, how);
  await folderAssignmentDeleteHook(ctx, how);

  expect(await folders(admin)).toHaveLength(left);
  expect(await stored(admin)).toHaveLength(left);
  expect(await folders(stranger)).toHaveLength(1);
  expect(await stored(stranger)).toHaveLength(1);
});
