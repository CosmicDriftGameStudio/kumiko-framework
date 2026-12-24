// The storage usage of a tenant: bytes and number of its files, kept up to date by every upload,
// delete, restore and forget.

import { describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { selectMany } from "../../db/query.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import type { SessionUser } from "../../engine/index.ts";
import { getFileRefExecutor } from "../create-file-ref.ts";
import { filesStorageTrackingFeature, tenantStorageUsageTable } from "../index.ts";
import { filesStage, pngBytes, pngFile } from "./files-stage.ts";

const files = filesStage({ features: [filesStorageTrackingFeature] });

const small = () => pngFile("small.png", pngBytes(20));
const large = () => pngFile("large.png", pngBytes(100));
const ONE_SMALL_FILE = [{ totalBytes: 20, fileCount: 1 }];
const NO_FILES = [{ totalBytes: 0, fileCount: 0 }];

type UsageRow = { totalBytes: number; fileCount: number; lastUpdatedAt: Temporal.Instant | null };

/** Every usage row of the user's tenant once all stored events are counted. */
async function usageRows({ tenantId }: SessionUser): Promise<readonly UsageRow[]> {
  await files.stack.eventDispatcher?.runOnce();
  return selectMany<UsageRow>(files.stack.db, tenantStorageUsageTable, { tenantId });
}
const usage = async (user: SessionUser) =>
  (await usageRows(user)).map(({ totalBytes, fileCount }) => ({
    totalBytes: Number(totalBytes),
    fileCount: Number(fileCount),
  }));

async function remove(user: SessionUser, id: string): Promise<void> {
  expect((await files.request(user, id, { method: "DELETE" })).status).toBe(200);
}

// No route restores or forgets a file, so these run on the executor the routes write with.
async function change(verb: "restore" | "forget", user: SessionUser, id: string): Promise<void> {
  const db = createTenantDb({ db: files.stack.db, tenantId: user.tenantId });
  expect(await getFileRefExecutor()[verb]({ id }, user, db)).toMatchObject({ isSuccess: true });
}

describe("the storage usage of a tenant", () => {
  test("uploads add up on the tenant's one row, another tenant has its own", async () => {
    const user = userOfNewTenant();
    const stranger = userOfNewTenant();

    await files.upload(user, small());
    await files.upload(stranger, large());
    expect(await usage(user)).toEqual(ONE_SMALL_FILE);
    expect(await usage(stranger)).toEqual([{ totalBytes: 100, fileCount: 1 }]);

    await files.upload(user, large());
    expect(await usage(user)).toEqual([{ totalBytes: 120, fileCount: 2 }]);
    expect(await usage(stranger)).toEqual([{ totalBytes: 100, fileCount: 1 }]);
  });

  test("two uploads counted in the same run both count", async () => {
    const user = userOfNewTenant();
    await files.upload(user, small());
    await files.upload(user, large());
    expect(await usage(user)).toEqual([{ totalBytes: 120, fileCount: 2 }]);
  });

  test("a delete takes off the size of the deleted file, not of the other one", async () => {
    const user = userOfNewTenant();
    const id = await files.upload(user, small());
    await files.upload(user, large());
    expect(await usage(user)).toEqual([{ totalBytes: 120, fileCount: 2 }]);

    await remove(user, id);
    expect(await usage(user)).toEqual([{ totalBytes: 100, fileCount: 1 }]);
  });

  test("a delete followed by a restore leaves the usage as it was", async () => {
    const user = userOfNewTenant();
    const id = await files.upload(user, small());
    expect(await usage(user)).toEqual(ONE_SMALL_FILE);

    await remove(user, id);
    expect(await usage(user)).toEqual(NO_FILES);
    await change("restore", user, id);
    expect(await usage(user)).toEqual(ONE_SMALL_FILE);
  });

  test("forgetting takes a file off once, whether it was deleted before or not", async () => {
    const user = userOfNewTenant();
    const active = await files.upload(user, small());
    const deletedBefore = await files.upload(user, large());
    expect(await usage(user)).toEqual([{ totalBytes: 120, fileCount: 2 }]);

    await remove(user, deletedBefore);
    expect(await usage(user)).toEqual(ONE_SMALL_FILE);
    await change("forget", user, deletedBefore);
    expect(await usage(user)).toEqual(ONE_SMALL_FILE);
    await change("forget", user, active);
    expect(await usage(user)).toEqual(NO_FILES);
  });

  test("lastUpdatedAt is set and never goes back", async () => {
    const user = userOfNewTenant();
    const updatedAfterUpload = async () => {
      await files.upload(user, small());
      const [row] = await usageRows(user);
      if (!row?.lastUpdatedAt) throw new Error("the usage row has no lastUpdatedAt");
      expect(row.lastUpdatedAt).toBeInstanceOf(Temporal.Instant);
      return row.lastUpdatedAt;
    };

    const first = await updatedAfterUpload();
    expect(Temporal.Instant.compare(await updatedAfterUpload(), first)).toBeGreaterThanOrEqual(0);
  });
});
