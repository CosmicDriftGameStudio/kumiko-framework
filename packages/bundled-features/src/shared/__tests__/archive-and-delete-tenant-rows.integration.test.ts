import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createTenantDataDestroyDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { TenantDataHookCtx } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { folderEntity } from "../../folders/entity.ts";
import { createFoldersFeature, FoldersHandlers } from "../../folders/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/index.ts";
import {
  archiveAndDeleteTenantRows,
  archiveAndDeleteTenantRowsInBatches,
} from "../archive-and-delete-tenant-rows.ts";

// One row more than the internal batch of 500, so a full first batch leaves a remainder.
const ROW_COUNT = 501;
const tenantOne = testTenantId(71);
const tenantTwo = testTenantId(72);
const adminOne = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantOne });
const adminTwo = createTestUser({ roles: ["TenantAdmin"], tenantId: tenantTwo });
const folderTable = buildEntityTable(folderEntity);
const REASON = "test: batched archive-and-delete of folder rows";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createFoldersFeature({ parents: ["account"] }),
    ],
  });
  await unsafeCreateEntityTable(stack.db, folderEntity);
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [eventsTable, "read_folders"]);
  await createFolders(adminOne, ROW_COUNT);
  await createFolders(adminTwo, 3);
});

async function createFolders(admin: typeof adminOne, count: number): Promise<void> {
  const chunkSize = 25;
  for (let start = 0; start < count; start += chunkSize) {
    const chunk = Array.from({ length: Math.min(chunkSize, count - start) }, (_, offset) =>
      stack.http.writeOk(FoldersHandlers.createFolder, { name: `folder-${start + offset}` }, admin),
    );
    await Promise.all(chunk);
  }
}

function hookCtx(deadlineAt?: number): TenantDataHookCtx {
  return {
    db: createTenantDataDestroyDb({
      db: stack.db,
      tenantId: tenantOne,
      grants: { unsafeRaw: { reason: REASON, grants: ["unsafeRaw"] } },
    }),
    registry: stack.registry,
    tenantId: tenantOne,
    ...(deadlineAt !== undefined && { deadlineAt }),
  };
}

async function rowCount(tenantId: typeof tenantOne): Promise<number> {
  return (await selectMany(stack.db, folderTable, { tenantId })).length;
}

describe("archiveAndDeleteTenantRowsInBatches", () => {
  test("a deadline in the past stops after the first batch and leaves the rest for the next tick", async () => {
    const first = await archiveAndDeleteTenantRowsInBatches(
      hookCtx(Date.now() - 1),
      folderTable,
      "folder",
      REASON,
    );
    expect(first.done).toBe(false);
    expect(first.ids).toHaveLength(500);
    expect(await rowCount(tenantOne)).toBe(ROW_COUNT - 500);

    const second = await archiveAndDeleteTenantRowsInBatches(
      hookCtx(Date.now() - 1),
      folderTable,
      "folder",
      REASON,
    );
    expect(second.done).toBe(true);
    expect(second.ids).toHaveLength(1);
    expect(await rowCount(tenantOne)).toBe(0);
    expect(await rowCount(tenantTwo)).toBe(3);
  });

  test("without a deadline every row of the tenant is gone in one call", async () => {
    const outcome = await archiveAndDeleteTenantRowsInBatches(
      hookCtx(),
      folderTable,
      "folder",
      REASON,
    );
    expect(outcome.done).toBe(true);
    expect(outcome.ids).toHaveLength(ROW_COUNT);
    expect(await rowCount(tenantOne)).toBe(0);
    expect(await rowCount(tenantTwo)).toBe(3);
  });
});

describe("archiveAndDeleteTenantRows", () => {
  test("returns every removed id as a plain list even when the context carries an expired deadline", async () => {
    const ids = await archiveAndDeleteTenantRows(
      hookCtx(Date.now() - 1),
      folderTable,
      "folder",
      REASON,
    );
    expect(ids).toHaveLength(ROW_COUNT);
    expect(new Set(ids).size).toBe(ROW_COUNT);
    expect(await rowCount(tenantOne)).toBe(0);
    expect(await rowCount(tenantTwo)).toBe(3);
  });
});
