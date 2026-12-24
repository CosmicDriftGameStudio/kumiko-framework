import { beforeEach, expect, test } from "bun:test";
import {
  buildEntityTable,
  createTenantDataDestroyDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, TenantDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { folderEntity } from "../../folders/entity.ts";
import { createFoldersFeature, FoldersHandlers } from "../../folders/index.ts";
import {
  archiveAndDeleteTenantRows,
  archiveAndDeleteTenantRowsInBatches,
} from "../archive-and-delete-tenant-rows.ts";

// One row more than the internal batch of 500, so a full first batch leaves a remainder.
const ROW_COUNT = 501;
const REASON = "test: batched archive-and-delete of folder rows";
const folderTable = buildEntityTable(folderEntity);

const stack = setupTestStackForSuite(() => ({
  features: [...identityFeatures(), createFoldersFeature({ parents: ["account"] })],
}));

let destroyed: SessionUser;
let bystander: SessionUser;
beforeEach(async () => {
  destroyed = userOfNewTenant();
  bystander = userOfNewTenant();
  await createFolders(destroyed, ROW_COUNT);
  await createFolders(bystander, 3);
});

async function createFolders(admin: SessionUser, count: number): Promise<void> {
  const chunkSize = 25;
  const names = Array.from({ length: count }, (_, index) => ({ name: `folder-${index}` }));
  for (let start = 0; start < count; start += chunkSize) {
    const chunk = names.slice(start, start + chunkSize);
    await Promise.all(
      chunk.map((folder) => stack.http.writeOk(FoldersHandlers.createFolder, folder, admin)),
    );
  }
}

const EXPIRED = { deadlineAt: Date.now() - 1 };
function hookCtx(deadline: { deadlineAt?: number } = {}): TenantDataHookCtx {
  const { tenantId } = destroyed;
  const grants = { unsafeRaw: { reason: REASON, grants: ["unsafeRaw"] } } as const;
  const db = createTenantDataDestroyDb({ db: stack.db, tenantId, grants });
  return { db, registry: stack.registry, tenantId, ...deadline };
}
const runBatches = (ctx: TenantDataHookCtx) =>
  archiveAndDeleteTenantRowsInBatches(ctx, folderTable, "folder", REASON);

async function rowsLeft() {
  const count = async ({ tenantId }: SessionUser) =>
    (await selectMany(stack.db, folderTable, { tenantId })).length;
  return { destroyed: await count(destroyed), bystander: await count(bystander) };
}

test("a deadline in the past stops after the first batch and leaves the rest for the next tick", async () => {
  const first = await runBatches(hookCtx(EXPIRED));
  expect(first.done).toBe(false);
  expect(first.ids).toHaveLength(500);
  expect(await rowsLeft()).toEqual({ destroyed: 1, bystander: 3 });

  const second = await runBatches(hookCtx(EXPIRED));
  expect(second.done).toBe(true);
  expect(second.ids).toHaveLength(1);
  expect(await rowsLeft()).toEqual({ destroyed: 0, bystander: 3 });
});

test("without a deadline every row of the tenant is gone in one call", async () => {
  const outcome = await runBatches(hookCtx());
  expect(outcome.done).toBe(true);
  expect(outcome.ids).toHaveLength(ROW_COUNT);
  expect(await rowsLeft()).toEqual({ destroyed: 0, bystander: 3 });
});

test("archiveAndDeleteTenantRows returns every removed id as a plain list, even with an expired deadline", async () => {
  const ids = await archiveAndDeleteTenantRows(hookCtx(EXPIRED), folderTable, "folder", REASON);
  expect(ids).toHaveLength(ROW_COUNT);
  expect(new Set(ids).size).toBe(ROW_COUNT);
  expect(await rowsLeft()).toEqual({ destroyed: 0, bystander: 3 });
});
